import { createServer, get, type Server } from 'node:http'
import path from 'node:path'

import express from 'express'
import { Registry } from 'prom-client'

import { createSafeRequestListener, errorHandler } from './error-handler.ts'
import {
  createTelemetryMiddleware,
  markMetricsHandled,
  markStaticServed,
} from './http-telemetry.ts'
import { logger } from './logger.ts'
import { createHttpMetrics } from './metrics.ts'
import { resolveAssetPattern, resolveRoutePattern } from './route-pattern.ts'

describe('Express telemetry integration', () => {
  const metrics = createHttpMetrics(new Registry())
  let server: Server
  let baseUrl: string
  let failStream: () => void

  beforeAll(async () => {
    vi.spyOn(logger, 'info').mockImplementation(() => {})
    const app = express()
    app.use(
      createTelemetryMiddleware({
        resolveRoute: (pathname) =>
          resolveRoutePattern({ root: { id: 'root', path: '/' } }, pathname),
        resolveAssetRoute: resolveAssetPattern,
        isProduction: true,
        metrics,
      })
    )
    app.use('/assets', markStaticServed(express.static(path.resolve('public'))))
    app.use(markStaticServed(express.static(path.resolve('public'))))
    app.get('/api/metrics', markMetricsHandled, (_req, res) =>
      res.send('metrics')
    )
    app.get(
      '/test-stream',
      createSafeRequestListener(
        (request) =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('partial'))
                failStream = () =>
                  controller.error(
                    new Error(`${request.method} private-marker`)
                  )
              },
            })
          )
      )
    )
    app.get(
      '/test-fetch-error',
      createSafeRequestListener(() => {
        throw new Error('private-marker')
      })
    )
    app.get('/test-error', () => {
      throw new Error('unexpected failure')
    })
    app.all('*', (_req, res) => res.sendStatus(404))
    app.use(errorHandler)
    server = createServer(app)
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No port')
    baseUrl = `http://127.0.0.1:${address.port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    )
    vi.restoreAllMocks()
  })

  it('distinguishes served files, redirects and malformed paths', async () => {
    const request = (path: string) =>
      fetch(`${baseUrl}${path}`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(2000),
      })
    expect((await request('/robots.txt')).status).toBe(200)
    expect((await request('/assets')).status).toBe(301)
    const errorLog = vi.spyOn(logger, 'error').mockImplementation(() => {})
    const warningLog = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    expect((await request('/bad%ZZ')).status).toBe(400)
    expect(errorLog).not.toHaveBeenCalled()
    expect(warningLog).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(warningLog.mock.calls[0]?.[0]))).toMatchObject({
      level: 'warn',
      status: 400,
      route: 'unmatched',
    })
    errorLog.mockRestore()
    warningLog.mockRestore()
    const body = await metrics.registry.metrics()
    expect(body).toContain('route="/static/*",status="200"')
    expect(body).toContain('route="redirect",status="301"')
    expect(body).toContain('route="unmatched",status="400"')
  })

  it('logs unexpected errors as JSON with the request id and no production stack', async () => {
    const errorLog = vi.spyOn(logger, 'error').mockImplementation(() => {})
    const response = await fetch(`${baseUrl}/test-error`, {
      headers: { 'x-request-id': 'error-probe' },
    })
    expect(response.status).toBe(500)
    expect(errorLog).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(errorLog.mock.calls[0]?.[0]))).toEqual({
      level: 'error',
      request_id: 'error-probe',
      msg: 'request',
      status: 500,
      route: 'unmatched',
      method: 'GET',
      timestamp: expect.any(String),
      duration_ms: expect.any(Number),
    })
    errorLog.mockRestore()
  })

  it('keeps adapter failures private before and after headers', async () => {
    const raw = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    try {
      const failed = await fetch(`${baseUrl}/test-fetch-error`)
      expect(failed.status).toBe(500)
      expect(await failed.text()).toBe('Internal Server Error')
      expect(error).toHaveBeenCalledTimes(1)
      const stream = await fetch(`${baseUrl}/test-stream`)
      expect(stream.status).toBe(200)
      failStream()
      await expect(stream.text()).rejects.toThrow()
      await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1))
      expect(JSON.parse(String(warn.mock.calls[0]?.[0]))).toMatchObject({
        status: 499,
        request_id: stream.headers.get('x-request-id'),
      })
      expect(raw).not.toHaveBeenCalled()
    } finally {
      raw.mockRestore()
      error.mockRestore()
      warn.mockRestore()
    }
  })

  it('labels conditional static file responses with their asset routes', async () => {
    for (const [url, route] of [
      ['/assets/robots.txt', '/assets/*'],
      ['/robots.txt', '/static/*'],
    ]) {
      const initial = await fetch(`${baseUrl}${url}`)
      const etag = initial.headers.get('etag')
      expect(etag).toBeTruthy()
      const status = await new Promise<number | undefined>(
        (resolve, reject) => {
          get(
            `${baseUrl}${url}`,
            { headers: { 'If-None-Match': etag! } },
            (res) => {
              res.resume()
              res.on('end', () => resolve(res.statusCode))
            }
          ).on('error', reject)
        }
      )
      expect(status).toBe(304)
      expect(await metrics.registry.metrics()).toContain(
        `route="${route}",status="304"`
      )
    }
  })

  it('excludes all Express-matched metrics endpoint variants', async () => {
    const before = await metrics.registry.metrics()
    for (const route of ['/api/metrics', '/api/metrics/', '/API/METRICS']) {
      expect((await fetch(`${baseUrl}${route}`)).status).toBe(200)
    }
    expect(await metrics.registry.metrics()).toBe(before)
  })
})
