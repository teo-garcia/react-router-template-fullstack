import { EventEmitter } from 'node:events'

import type { Request, Response } from 'express'
import { Registry } from 'prom-client'

import {
  createTelemetryMiddleware,
  markMetricsHandled,
  markStaticServed,
  METRICS_HANDLED_LOCAL,
  ROUTER_HANDLED_LOCAL,
  STATIC_SERVED_LOCAL,
} from './http-telemetry.ts'
import { logger } from './logger.ts'
import { createHttpMetrics } from './metrics.ts'
import { resolveAssetPattern } from './route-pattern.ts'

type FakeResponse = EventEmitter & {
  statusCode: number
  headers: Record<string, string>
  locals: Record<string, unknown>
  setHeader: (name: string, value: string) => void
}

const createResponse = (): FakeResponse => {
  const res = new EventEmitter() as FakeResponse
  res.statusCode = 200
  res.headers = {}
  res.locals = {}
  res.setHeader = (name, value) => {
    res.headers[name.toLowerCase()] = value
  }
  return res
}

const createRequest = (path: string, headers: Record<string, string> = {}) =>
  ({ method: 'GET', path, headers }) as unknown as Request

const setup = ({
  isProduction = true,
  resolveRoute = () => '/tasks/:id',
  enabled = true,
}: {
  isProduction?: boolean
  resolveRoute?: (pathname: string) => string | Promise<string>
  enabled?: boolean
} = {}) => {
  const metrics = createHttpMetrics(new Registry())
  const middleware = createTelemetryMiddleware({
    resolveRoute,
    resolveAssetRoute: resolveAssetPattern,
    isProduction,
    metrics: enabled ? metrics : undefined,
  })
  return { metrics, middleware }
}

describe('createTelemetryMiddleware', () => {
  it.each(['finish', 'close'])(
    'records only the first event when %s arrives first',
    async (event) => {
      const warning = vi.spyOn(logger, 'warn').mockImplementation(() => {})
      const info = vi.spyOn(logger, 'info').mockImplementation(() => {})
      const { middleware } = setup()
      const res = createResponse()
      const next = vi.fn()
      middleware(
        createRequest('/tasks/private-marker', { 'x-request-id': 'probe-2' }),
        res as unknown as Response,
        next
      )
      await vi.waitFor(() => expect(next).toHaveBeenCalled())
      res.locals[ROUTER_HANDLED_LOCAL] = true
      res.emit(event)
      res.emit(event === 'close' ? 'finish' : 'close')
      const calls = [...warning.mock.calls, ...info.mock.calls]
      expect(calls).toHaveLength(1)
      expect(JSON.parse(String(calls[0]?.[0]))).toMatchObject({
        level: event === 'close' ? 'warn' : 'info',
        status: event === 'close' ? 499 : 200,
        route: '/tasks/:id',
        request_id: 'probe-2',
      })
      info.mockRestore()
      warning.mockRestore()
    }
  )

  it('echoes the request id and records the matched route pattern', async () => {
    const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const { metrics, middleware } = setup()
    const req = createRequest('/tasks/123', { 'x-request-id': 'probe-1' })
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    expect(res.headers['x-request-id']).toBe('probe-1')
    expect(req.headers['x-request-id']).toBe('probe-1')

    res.locals[ROUTER_HANDLED_LOCAL] = true
    res.statusCode = 200
    res.emit('finish')

    const body = await metrics.registry.metrics()
    expect(body).toContain(
      'http_requests_total{method="GET",route="/tasks/:id",status="200"} 1'
    )

    expect(logSpy).toHaveBeenCalledTimes(1)
    const entry = JSON.parse(String(logSpy.mock.calls[0]?.[0]))
    expect(entry).toMatchObject({
      level: 'info',
      msg: 'request',
      method: 'GET',
      route: '/tasks/:id',
      status: 200,
      request_id: 'probe-1',
    })
    expect(typeof entry.timestamp).toBe('string')
    expect(typeof entry.duration_ms).toBe('number')
    logSpy.mockRestore()
  })

  it.each(['bad id!', ''])(
    'passes the replacement for %s to the proxy',
    async (id) => {
      const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
      const { middleware } = setup()
      const req = createRequest('/tasks/123', id ? { 'x-request-id': id } : {})
      const res = createResponse()

      middleware(req, res as unknown as Response, vi.fn())
      await vi.waitFor(() =>
        expect(res.headers['x-request-id']).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
        )
      )
      expect(req.headers['x-request-id']).toBe(res.headers['x-request-id'])
      logSpy.mockRestore()
    }
  )

  it('never counts requests to the metrics endpoint itself', async () => {
    const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const { metrics, middleware } = setup({
      resolveRoute: () => '/api/metrics',
    })
    const req = createRequest('/api/metrics')
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.locals[METRICS_HANDLED_LOCAL] = true
    res.emit('finish')

    const body = await metrics.registry.metrics()
    expect(body).not.toContain('http_requests_total{')
    expect(logSpy).toHaveBeenCalledTimes(1)
    logSpy.mockRestore()
  })

  it('excludes metrics endpoint variants express accepts (case, trailing slash)', async () => {
    const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const { metrics, middleware } = setup({ resolveRoute: () => 'unmatched' })
    const req = createRequest('/API/METRICS/')
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.locals[METRICS_HANDLED_LOCAL] = true
    res.emit('finish')

    const body = await metrics.registry.metrics()
    expect(body).not.toContain('http_requests_total{')
    const entry = JSON.parse(String(logSpy.mock.calls[0]?.[0]))
    expect(entry.route).toBe('/api/metrics')
    logSpy.mockRestore()
  })

  it('labels served build assets with /assets/* instead of unmatched', async () => {
    const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const { metrics, middleware } = setup({ resolveRoute: () => 'unmatched' })
    const req = createRequest('/assets/app-abc123.js')
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.locals[STATIC_SERVED_LOCAL] = true
    res.emit('finish')

    const body = await metrics.registry.metrics()
    expect(body).toContain(
      'http_requests_total{method="GET",route="/assets/*",status="200"} 1'
    )
    expect(body).not.toContain('route="unmatched"')
    logSpy.mockRestore()
  })

  it('labels other served static files with /static/*', async () => {
    const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const { metrics, middleware } = setup({ resolveRoute: () => 'unmatched' })
    const req = createRequest('/favicon.ico')
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.locals[STATIC_SERVED_LOCAL] = true
    res.emit('finish')

    const body = await metrics.registry.metrics()
    expect(body).toContain(
      'http_requests_total{method="GET",route="/static/*",status="200"} 1'
    )
    logSpy.mockRestore()
  })

  it('labels unserved error responses as unmatched, not static', async () => {
    const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const { metrics, middleware } = setup({ resolveRoute: () => '/*' })
    const req = createRequest('/bad%ZZ')
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.statusCode = 400
    res.emit('finish')

    const body = await metrics.registry.metrics()
    expect(body).toContain(
      'http_requests_total{method="GET",route="unmatched",status="400"} 1'
    )
    expect(body).not.toContain('route="/static/*"')
    logSpy.mockRestore()
  })

  it('labels 3xx responses no route matched as redirect', async () => {
    const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const { metrics, middleware } = setup({ resolveRoute: () => '/*' })
    const req = createRequest('/assets')
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.locals[STATIC_SERVED_LOCAL] = true
    res.statusCode = 301
    res.emit('finish')

    const body = await metrics.registry.metrics()
    expect(body).toContain(
      'http_requests_total{method="GET",route="redirect",status="301"} 1'
    )
    logSpy.mockRestore()
  })

  it('keeps unmatched for router-handled requests no route matched', async () => {
    const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const { metrics, middleware } = setup({ resolveRoute: () => 'unmatched' })
    const req = createRequest('/no/such/path')
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.locals[ROUTER_HANDLED_LOCAL] = true
    res.statusCode = 404
    res.emit('finish')

    const body = await metrics.registry.metrics()
    expect(body).toContain(
      'http_requests_total{method="GET",route="unmatched",status="404"} 1'
    )
    logSpy.mockRestore()
  })

  it('falls back to unmatched when route resolution fails', async () => {
    const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const { metrics, middleware } = setup({
      resolveRoute: () => Promise.reject(new Error('build unavailable')),
    })
    const req = createRequest('/tasks/123')
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.locals[ROUTER_HANDLED_LOCAL] = true
    res.emit('finish')

    const body = await metrics.registry.metrics()
    expect(body).toContain('route="unmatched"')
    logSpy.mockRestore()
  })

  it('logs human-readable lines in development', async () => {
    const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const { middleware } = setup({ isProduction: false })
    const req = createRequest('/tasks/123', { 'x-request-id': 'probe-1' })
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.locals[ROUTER_HANDLED_LOCAL] = true
    res.emit('finish')

    expect(logSpy).toHaveBeenCalledTimes(1)
    const line = String(logSpy.mock.calls[0]?.[0])
    expect(line).toContain('probe-1 GET /tasks/:id 200')
    expect(() => JSON.parse(line)).toThrow()
    logSpy.mockRestore()
  })

  it('still logs when metrics are disabled', async () => {
    const logSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const { middleware } = setup({ enabled: false })
    const req = createRequest('/tasks/123')
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.locals[ROUTER_HANDLED_LOCAL] = true
    res.emit('finish')

    expect(logSpy).toHaveBeenCalledTimes(1)
    logSpy.mockRestore()
  })
})

describe('markStaticServed', () => {
  const run = (serve: Parameters<typeof markStaticServed>[0]) => {
    const res = createResponse()
    const next = vi.fn()
    markStaticServed(serve)(
      createRequest('/favicon.ico'),
      res as unknown as Response,
      next
    )
    return { res, next }
  }

  it('marks the response while the static handler owns it', () => {
    const { res, next } = run(() => {})
    expect(res.locals[STATIC_SERVED_LOCAL]).toBe(true)
    expect(next).not.toHaveBeenCalled()
  })

  it('clears the mark on synchronous fall-through', () => {
    const { res, next } = run((_req, _res, next) => next())
    expect(res.locals[STATIC_SERVED_LOCAL]).toBe(false)
    expect(next).toHaveBeenCalled()
  })

  it('clears the mark on asynchronous fall-through (e.g. missing file)', async () => {
    const { res, next } = run((_req, _res, next) => {
      setTimeout(() => next(), 5)
    })
    expect(res.locals[STATIC_SERVED_LOCAL]).toBe(true)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    expect(res.locals[STATIC_SERVED_LOCAL]).toBe(false)
  })

  it('clears the mark when the handler errors out (e.g. malformed path)', async () => {
    const failure = new Error('bad path')
    const { res, next } = run((_req, _res, next) => {
      setTimeout(() => next(failure), 5)
    })
    await vi.waitFor(() => expect(next).toHaveBeenCalledWith(failure))
    expect(res.locals[STATIC_SERVED_LOCAL]).toBe(false)
  })
})

describe('markMetricsHandled', () => {
  it('flags the response for the metrics endpoint', () => {
    const res = createResponse()
    const next = vi.fn()
    markMetricsHandled(
      createRequest('/api/metrics'),
      res as unknown as Response,
      next
    )
    expect(res.locals[METRICS_HANDLED_LOCAL]).toBe(true)
    expect(next).toHaveBeenCalled()
  })
})
