import { EventEmitter } from 'node:events'

import type { Request, Response } from 'express'
import { Registry } from 'prom-client'

import {
  createTelemetryMiddleware,
  ROUTER_HANDLED_LOCAL,
} from './http-telemetry.ts'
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
  it('echoes the request id and records the matched route pattern', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { metrics, middleware } = setup()
    const req = createRequest('/tasks/123', { 'x-request-id': 'probe-1' })
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    expect(res.headers['x-request-id']).toBe('probe-1')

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

  it('generates a request id when the incoming value is invalid', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { middleware } = setup()
    const req = createRequest('/tasks/123', { 'x-request-id': 'bad id!' })
    const res = createResponse()

    middleware(req, res as unknown as Response, vi.fn())
    await vi.waitFor(() =>
      expect(res.headers['x-request-id']).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      )
    )
    logSpy.mockRestore()
  })

  it('never counts requests to the metrics endpoint itself', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { metrics, middleware } = setup({
      resolveRoute: () => '/api/metrics',
    })
    const req = createRequest('/api/metrics')
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.emit('finish')

    const body = await metrics.registry.metrics()
    expect(body).not.toContain('http_requests_total{')
    expect(logSpy).toHaveBeenCalledTimes(1)
    logSpy.mockRestore()
  })

  it('labels served build assets with /assets/* instead of unmatched', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { metrics, middleware } = setup({ resolveRoute: () => 'unmatched' })
    const req = createRequest('/assets/app-abc123.js')
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.emit('finish')

    const body = await metrics.registry.metrics()
    expect(body).toContain(
      'http_requests_total{method="GET",route="/assets/*",status="200"} 1'
    )
    expect(body).not.toContain('route="unmatched"')
    logSpy.mockRestore()
  })

  it('labels other served static files with /static/*', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { metrics, middleware } = setup({ resolveRoute: () => 'unmatched' })
    const req = createRequest('/favicon.ico')
    const res = createResponse()
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.emit('finish')

    const body = await metrics.registry.metrics()
    expect(body).toContain(
      'http_requests_total{method="GET",route="/static/*",status="200"} 1'
    )
    logSpy.mockRestore()
  })

  it('keeps unmatched for router-handled requests no route matched', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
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
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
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
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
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
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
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
