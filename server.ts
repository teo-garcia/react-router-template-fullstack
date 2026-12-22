import { createServer } from 'node:http'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { createRequestListener } from '@remix-run/node-fetch-server'
import compression from 'compression'
import express from 'express'
import { collectDefaultMetrics, Registry } from 'prom-client'
import { createRequestHandler, type ServerBuild } from 'react-router'
import type { ViteDevServer } from 'vite'

import { errorHandler } from './app/lib/server/error-handler.ts'
import {
  createTelemetryMiddleware,
  markMetricsHandled,
  markRouterHandled,
  markStaticServed,
} from './app/lib/server/http-telemetry.ts'
import { logFailure, logStarted } from './app/lib/server/logger.ts'
import {
  createHttpMetrics,
  createMetricsHandler,
  isMetricsEnabled,
  METRICS_PATH,
} from './app/lib/server/metrics.ts'
import {
  resolveAssetPattern,
  resolveRoutePattern,
} from './app/lib/server/route-pattern.ts'
import { securityHeaders } from './app/lib/server/security-headers.ts'
import {
  closeConnectionsOnDrain,
  createGracefulShutdown,
} from './app/lib/server/shutdown.ts'
import { initTracing, isTracingEnabled } from './app/lib/server/tracing.ts'

// Real environment variables take precedence over `.env` values.
try {
  process.loadEnvFile()
} catch {
  // No `.env` file present; rely on the process environment.
}

process.env.NODE_ENV ??= 'production'
const isProduction = process.env.NODE_ENV === 'production'

const readFlag = (name: string): string | undefined => {
  const index = process.argv.indexOf(name)
  if (index !== -1) return process.argv[index + 1]
  const prefix = `${name}=`
  const inline = process.argv.find((arg) => arg.startsWith(prefix))
  return inline?.slice(prefix.length)
}

const parsePort = (value: string | undefined): number | undefined => {
  if (!value) return undefined
  const port = Number(value)
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : undefined
}

function startupFailed(): never {
  logFailure('startup_failed')
  process.exit(1)
}

const port =
  parsePort(readFlag('--port')) ?? parsePort(process.env.PORT) ?? 3000
const host = readFlag('--host') ?? process.env.HOST

// Start tracing before the app is imported so server spans cover startup.
const tracing = initTracing({
  enabled: isTracingEnabled(process.env.OTEL_ENABLED),
  serviceName: process.env.OTEL_SERVICE_NAME,
})

const metricsEnabled = isMetricsEnabled(process.env.METRICS_ENABLED)
const registry = new Registry()
const metrics = metricsEnabled ? createHttpMetrics(registry) : undefined
if (metricsEnabled) {
  collectDefaultMetrics({ register: registry })
}

const httpServer = createServer()
const beginConnectionDrain = closeConnectionsOnDrain(httpServer)

let requestHandler: (request: Request) => Promise<Response>
let resolveRoute: (pathname: string) => string | Promise<string>
let viteDevServer: ViteDevServer | undefined

if (isProduction) {
  const buildUrl = pathToFileURL(path.resolve('build/server/index.js')).href
  const build = (await import(buildUrl).catch(startupFailed)) as ServerBuild
  requestHandler = createRequestHandler(build, 'production')
  resolveRoute = (pathname) => resolveRoutePattern(build.routes, pathname)
} else {
  const { createServer: createViteServer } = await import('vite')
  const devServer = await createViteServer({
    server: { middlewareMode: true, hmr: { server: httpServer } },
  })
  viteDevServer = devServer
  const loadBuild = () =>
    devServer.ssrLoadModule(
      'virtual:react-router/server-build'
    ) as Promise<ServerBuild>
  requestHandler = createRequestHandler(loadBuild, 'development')
  resolveRoute = async (pathname) =>
    resolveRoutePattern((await loadBuild()).routes, pathname)
}

const app = express()
app.disable('x-powered-by')
app.use((_req, res, next) => {
  for (const [key, value] of securityHeaders) res.setHeader(key, value)
  next()
})
app.use(compression())
app.use(
  createTelemetryMiddleware({
    resolveRoute,
    resolveAssetRoute: resolveAssetPattern,
    isProduction,
    metrics,
    tracer: tracing?.tracer,
  })
)

if (viteDevServer) {
  app.use(markStaticServed(viteDevServer.middlewares))
} else {
  const clientBuild = path.resolve('build/client')
  app.use(
    '/assets',
    markStaticServed(
      express.static(path.join(clientBuild, 'assets'), {
        immutable: true,
        maxAge: '1y',
      })
    )
  )
  app.use(markStaticServed(express.static(clientBuild)))
  app.use(
    markStaticServed(express.static(path.resolve('public'), { maxAge: '1h' }))
  )
}

app.get(
  METRICS_PATH,
  markMetricsHandled,
  createRequestListener(
    createMetricsHandler({ enabled: metricsEnabled, registry })
  )
)
app.all('*', markRouterHandled, createRequestListener(requestHandler))
app.use(errorHandler)

httpServer.on('request', app)
httpServer.once('error', startupFailed)
httpServer.listen(port, host, () => {
  httpServer.off('error', startupFailed)
  logStarted(port)
})

// Drain in-flight requests first, then flush tracing (errors caught and
// logged), then exit; a bounded timeout prevents a hung shutdown.
const shutdown = createGracefulShutdown({
  drain: async () => {
    beginConnectionDrain()
    const httpClose = new Promise<void>((resolve, reject) => {
      httpServer.close((error) => (error ? reject(error) : resolve()))
      httpServer.closeIdleConnections()
    })
    await Promise.all([httpClose, viteDevServer?.close()])
  },
  shutdownTracing: tracing?.shutdown,
})
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
