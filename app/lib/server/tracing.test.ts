import { EventEmitter } from 'node:events'

import { SpanKind, SpanStatusCode } from '@opentelemetry/api'
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace'
import type { Request, Response } from 'express'

import {
  createTelemetryMiddleware,
  ROUTER_HANDLED_LOCAL,
  STATIC_SERVED_LOCAL,
} from './http-telemetry.ts'
import { resolveAssetPattern } from './route-pattern.ts'
import {
  DEFAULT_SERVICE_NAME,
  initTracing,
  isTracingEnabled,
} from './tracing.ts'

describe('isTracingEnabled', () => {
  it('is opt-in', () => {
    expect(isTracingEnabled(undefined)).toBe(false)
    expect(isTracingEnabled('')).toBe(false)
    expect(isTracingEnabled('false')).toBe(false)
    expect(isTracingEnabled('true')).toBe(true)
    expect(isTracingEnabled(' TRUE ')).toBe(true)
  })
})

describe('initTracing', () => {
  it('does not start the SDK when disabled', () => {
    expect(initTracing({ enabled: false })).toBeUndefined()
  })

  it('defaults the service name to the repository name', () => {
    expect(DEFAULT_SERVICE_NAME).toBe('react-router-template-fullstack')
  })
})

describe('server request spans', () => {
  it('exports a SERVER span with route, method, status and request id', async () => {
    const exporter = new InMemorySpanExporter()
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    })
    const tracer = provider.getTracer('test')

    const middleware = createTelemetryMiddleware({
      resolveRoute: () => '/tasks/:id',
      isProduction: true,
      tracer,
    })

    const res = new EventEmitter() as EventEmitter & {
      statusCode: number
      locals: Record<string, unknown>
      setHeader: () => void
    }
    res.statusCode = 200
    res.locals = { [ROUTER_HANDLED_LOCAL]: true }
    res.setHeader = () => {}
    const req = {
      method: 'GET',
      path: '/tasks/123',
      headers: { 'x-request-id': 'span-probe' },
    } as unknown as Request
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.emit('finish')
    await provider.forceFlush()

    const spans = exporter.getFinishedSpans()
    expect(spans).toHaveLength(1)
    const span = spans[0]
    expect(span?.name).toBe('GET /tasks/:id')
    expect(span?.kind).toBe(SpanKind.SERVER)
    expect(span?.attributes).toMatchObject({
      'http.request.method': 'GET',
      'http.route': '/tasks/:id',
      'url.path': '/tasks/123',
      'request.id': 'span-probe',
      'http.response.status_code': 200,
    })
    expect(span?.status.code).toBe(SpanStatusCode.UNSET)
    await provider.shutdown()
  })

  it('marks 5xx responses as errors on the span', async () => {
    const exporter = new InMemorySpanExporter()
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    })
    const middleware = createTelemetryMiddleware({
      resolveRoute: () => '/',
      isProduction: true,
      tracer: provider.getTracer('test'),
    })

    const res = new EventEmitter() as EventEmitter & {
      statusCode: number
      locals: Record<string, unknown>
      setHeader: () => void
    }
    res.statusCode = 500
    res.locals = { [ROUTER_HANDLED_LOCAL]: true }
    res.setHeader = () => {}
    const req = {
      method: 'GET',
      path: '/',
      headers: {},
    } as unknown as Request
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.emit('finish')
    await provider.forceFlush()

    const spans = exporter.getFinishedSpans()
    expect(spans[0]?.status.code).toBe(SpanStatusCode.ERROR)
    await provider.shutdown()
  })

  it('renames the span to the asset label when a static handler serves it', async () => {
    const exporter = new InMemorySpanExporter()
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    })
    const middleware = createTelemetryMiddleware({
      resolveRoute: () => 'unmatched',
      resolveAssetRoute: resolveAssetPattern,
      isProduction: true,
      tracer: provider.getTracer('test'),
    })

    const res = new EventEmitter() as EventEmitter & {
      statusCode: number
      locals: Record<string, unknown>
      setHeader: () => void
    }
    res.statusCode = 200
    res.locals = { [STATIC_SERVED_LOCAL]: true }
    res.setHeader = () => {}
    const req = {
      method: 'GET',
      path: '/assets/app-abc123.js',
      headers: {},
    } as unknown as Request
    const next = vi.fn()

    middleware(req, res as unknown as Response, next)
    await vi.waitFor(() => expect(next).toHaveBeenCalled())
    res.emit('finish')
    await provider.forceFlush()

    const spans = exporter.getFinishedSpans()
    expect(spans[0]?.name).toBe('GET /assets/*')
    expect(spans[0]?.attributes['http.route']).toBe('/assets/*')
    await provider.shutdown()
  })
})
