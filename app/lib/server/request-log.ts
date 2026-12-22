import { logger } from './logger.ts'

export type RequestLogEntry = {
  timestamp: string
  level: 'info' | 'warn' | 'error'
  msg: 'request'
  method: string
  route: string
  status: number
  duration_ms: number
  request_id: string
}

export const createRequestLogEntry = ({
  method,
  route,
  status,
  durationMs,
  requestId,
}: {
  method: string
  route: string
  status: number
  durationMs: number
  requestId: string
}): RequestLogEntry => ({
  timestamp: new Date().toISOString(),
  level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
  msg: 'request',
  method,
  route,
  status,
  duration_ms: Math.round(durationMs * 10) / 10,
  request_id: requestId,
})

/** One JSON line per request in production; human-readable in development. */
export const logRequest = (
  entry: RequestLogEntry,
  isProduction: boolean
): void => {
  if (isProduction) {
    logger[entry.level](JSON.stringify(entry))
    return
  }
  logger[entry.level](
    `${entry.request_id} ${entry.method} ${entry.route} ${entry.status} ${entry.duration_ms}ms`
  )
}
