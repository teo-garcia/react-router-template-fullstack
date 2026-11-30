import { Counter, Histogram, Registry } from 'prom-client'

export const METRICS_PATH = '/api/metrics'

const HTTP_LABELS = ['method', 'route', 'status'] as const

const KNOWN_METHODS = new Set([
  'CONNECT',
  'DELETE',
  'GET',
  'HEAD',
  'OPTIONS',
  'PATCH',
  'POST',
  'PUT',
  'TRACE',
])

export type HttpMetricLabels = {
  method: string
  route: string
  status: number
}

export type HttpMetrics = {
  registry: Registry
  observeRequest: (labels: HttpMetricLabels, durationSeconds: number) => void
}

/** Keeps the `method` label bounded instead of echoing arbitrary verbs. */
export const normalizeMethod = (method: string): string => {
  const upper = method.toUpperCase()
  return KNOWN_METHODS.has(upper) ? upper : 'OTHER'
}

/** Metrics are enabled by default; only `METRICS_ENABLED=false` disables. */
export const isMetricsEnabled = (value: string | undefined): boolean =>
  value?.trim().toLowerCase() !== 'false'

export const createHttpMetrics = (
  registry: Registry = new Registry()
): HttpMetrics => {
  const requestsTotal = new Counter({
    name: 'http_requests_total',
    help: 'Total number of HTTP requests.',
    labelNames: HTTP_LABELS,
    registers: [registry],
  })
  const requestDuration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration in seconds.',
    labelNames: HTTP_LABELS,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  })

  return {
    registry,
    observeRequest: (labels, durationSeconds) => {
      requestsTotal.inc(labels)
      requestDuration.observe(labels, durationSeconds)
    },
  }
}

/**
 * Prometheus scrape endpoint. Returns 404 when metrics are disabled so the
 * surface stays invisible unless explicitly turned on.
 */
export const createMetricsHandler =
  ({ enabled, registry }: { enabled: boolean; registry: Registry }) =>
  async (): Promise<Response> => {
    if (!enabled) {
      return new Response('Not Found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    }
    return new Response(await registry.metrics(), {
      status: 200,
      headers: { 'Content-Type': registry.contentType },
    })
  }
