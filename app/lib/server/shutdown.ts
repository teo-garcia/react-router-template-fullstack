import type { Server } from 'node:http'

import { logFailure } from './logger.ts'

export const SHUTDOWN_TIMEOUT_MS = 10_000
export const TRACING_TIMEOUT_MS = 2_000

/** Close keep-alive sockets as their in-flight responses finish during drain. */
export const closeConnectionsOnDrain = (server: Server): (() => void) => {
  let draining = false
  server.on('request', (_req, res) => {
    if (draining) res.setHeader('Connection', 'close')
    res.once('finish', () => {
      if (draining) setImmediate(() => server.closeIdleConnections())
    })
  })
  return () => {
    draining = true
  }
}

export type GracefulShutdownOptions = {
  /** Stops accepting connections and resolves once in-flight requests finish. */
  drain: () => Promise<void>
  shutdownTracing?: () => Promise<void>
  exit?: (code: number) => void
  timeoutMs?: number
  tracingTimeoutMs?: number
}

/**
 * Graceful shutdown: drain HTTP first, then flush tracing with errors caught
 * and logged, then exit. Drain timeout forces exit 1; tracing timeout exits 0.
 */
export const createGracefulShutdown = ({
  drain,
  shutdownTracing,
  exit = (code) => process.exit(code),
  timeoutMs = SHUTDOWN_TIMEOUT_MS,
  tracingTimeoutMs = TRACING_TIMEOUT_MS,
}: GracefulShutdownOptions): (() => void) => {
  let started = false
  return () => {
    if (started) return
    started = true

    void (async () => {
      let drainTimer: ReturnType<typeof setTimeout> | undefined
      try {
        const drained = await Promise.race([
          drain().then(() => true),
          new Promise<false>((resolve) => {
            drainTimer = setTimeout(() => resolve(false), timeoutMs)
          }),
        ])
        if (!drained) {
          logFailure('shutdown_failed')
          exit(1)
          return
        }
        if (drainTimer) clearTimeout(drainTimer)
        if (shutdownTracing) {
          let tracingTimer: ReturnType<typeof setTimeout> | undefined
          try {
            await Promise.race([
              shutdownTracing(),
              new Promise<void>((resolve) => {
                tracingTimer = setTimeout(resolve, tracingTimeoutMs)
              }),
            ])
          } finally {
            if (tracingTimer) clearTimeout(tracingTimer)
          }
        }
      } catch {
        logFailure('shutdown_failed')
      } finally {
        if (drainTimer) clearTimeout(drainTimer)
      }
      exit(0)
    })()
  }
}
