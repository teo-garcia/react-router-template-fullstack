import { Registry } from 'prom-client'

import {
  createHttpMetrics,
  createMetricsHandler,
  isMetricsEnabled,
  normalizeMethod,
} from './metrics.ts'

describe('isMetricsEnabled', () => {
  it('is enabled by default', () => {
    expect(isMetricsEnabled(undefined)).toBe(true)
    expect(isMetricsEnabled('')).toBe(true)
    expect(isMetricsEnabled('true')).toBe(true)
  })

  it('is disabled only by METRICS_ENABLED=false', () => {
    expect(isMetricsEnabled('false')).toBe(false)
    expect(isMetricsEnabled('FALSE')).toBe(false)
    expect(isMetricsEnabled(' false ')).toBe(false)
  })
})

describe('createMetricsHandler', () => {
  it('returns 404 when metrics are disabled', async () => {
    const handler = createMetricsHandler({
      enabled: false,
      registry: new Registry(),
    })
    const response = await handler()
    expect(response.status).toBe(404)
  })

  it('serves Prometheus text format when enabled', async () => {
    const registry = new Registry()
    const metrics = createHttpMetrics(registry)
    metrics.observeRequest(
      { method: 'GET', route: '/api/health', status: 200 },
      0.01
    )

    const handler = createMetricsHandler({ enabled: true, registry })
    const response = await handler()
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe(
      'text/plain; version=0.0.4; charset=utf-8'
    )
    const body = await response.text()
    expect(body).toContain(
      'http_requests_total{method="GET",route="/api/health",status="200"} 1'
    )
    expect(body).toContain('http_request_duration_seconds_bucket')
  })
})

describe('createHttpMetrics', () => {
  it('observes counters and histograms with bounded labels', async () => {
    const metrics = createHttpMetrics()
    metrics.observeRequest(
      { method: 'GET', route: '/tasks/:id', status: 200 },
      0.2
    )
    metrics.observeRequest(
      { method: 'GET', route: '/tasks/:id', status: 200 },
      0.4
    )

    const body = await metrics.registry.metrics()
    expect(body).toContain(
      'http_requests_total{method="GET",route="/tasks/:id",status="200"} 2'
    )
    expect(body).toContain(
      'http_request_duration_seconds_count{method="GET",route="/tasks/:id",status="200"} 2'
    )
  })
})

describe('normalizeMethod', () => {
  it('uppercases known methods', () => {
    expect(normalizeMethod('get')).toBe('GET')
    expect(normalizeMethod('POST')).toBe('POST')
  })

  it('keeps arbitrary verbs bounded', () => {
    expect(normalizeMethod('PROPFIND')).toBe('OTHER')
    expect(normalizeMethod('x'.repeat(64))).toBe('OTHER')
  })
})
