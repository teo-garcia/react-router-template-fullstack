export const SHUTDOWN_TIMEOUT_MS = 10_000

export type GracefulShutdownOptions = {
  /** Stops accepting connections and resolves once in-flight requests finish. */
  drain: () => Promise<void>
  shutdownTracing?: () => Promise<void>
  exit?: (code: number) => void
  logError?: (error: unknown) => void
  timeoutMs?: number
}

/**
 * Graceful shutdown: drain HTTP first, then flush tracing with errors caught
 * and logged, then exit. A bounded timeout guarantees the process cannot
 * hang forever (forced exit code 1). Repeated signals are ignored.
 */
export const createGracefulShutdown = ({
  drain,
  shutdownTracing,
  exit = (code) => process.exit(code),
  logError = (error) => console.error('[server] shutdown error', error),
  timeoutMs = SHUTDOWN_TIMEOUT_MS,
}: GracefulShutdownOptions): (() => void) => {
  let started = false
  return () => {
    if (started) return
    started = true

    const timer = setTimeout(() => exit(1), timeoutMs)
    void (async () => {
      try {
        await drain()
        await shutdownTracing?.()
      } catch (error) {
        logError(error)
      } finally {
        clearTimeout(timer)
        exit(0)
      }
    })()
  }
}
