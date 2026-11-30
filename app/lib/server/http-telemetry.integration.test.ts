import { createServer, type Server } from 'node:http'
import path from 'node:path'

import express from 'express'
import { Registry } from 'prom-client'

import {
  createTelemetryMiddleware,
  markMetricsHandled,
  markStaticServed,
} from './http-telemetry.ts'
import { createHttpMetrics } from './metrics.ts'

describe('Express telemetry integration', () => {
  const metrics = createHttpMetrics(new Registry())
  let server: Server

  beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const app = express()
    app.use(
      createTelemetryMiddleware({
        resolveRoute: () => '/*',
        isProduction: true,
        metrics,
      })
    )
    app.use('/assets', markStaticServed(express.static(path.resolve('public'))))
    app.use(markStaticServed(express.static(path.resolve('public'))))
    app.get('/api/metrics', markMetricsHandled, (_req, res) =>
      res.send('metrics')
    )
    app.all('*', (_req, res) => res.sendStatus(404))
    server = createServer(app)
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(43123, '127.0.0.1', resolve)
    })
  })

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    )
    vi.restoreAllMocks()
  })

  it('distinguishes served files, redirects and malformed paths', async () => {
    const request = (path: string) =>
      fetch(`http://127.0.0.1:43123${path}`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(2000),
      })
    expect((await request('/robots.txt')).status).toBe(200)
    expect((await request('/assets')).status).toBe(301)
    expect((await request('/bad%ZZ')).status).toBe(400)
    const body = await metrics.registry.metrics()
    expect(body).toContain('route="/static/*",status="200"')
    expect(body).toContain('route="redirect",status="301"')
    expect(body).toContain('route="unmatched",status="400"')
  })

  it('excludes all Express-matched metrics endpoint variants', async () => {
    const before = await metrics.registry.metrics()
    for (const route of ['/api/metrics', '/api/metrics/', '/API/METRICS']) {
      expect((await fetch(`http://127.0.0.1:43123${route}`)).status).toBe(200)
    }
    expect(await metrics.registry.metrics()).toBe(before)
  })
})
