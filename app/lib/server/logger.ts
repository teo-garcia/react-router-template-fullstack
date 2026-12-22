import loglevel from 'loglevel'

export const logger = loglevel.getLogger('app')
logger.setLevel('info', false)

export function logFailure(
  msg: 'startup_failed' | 'shutdown_failed' | 'msw_browser_start_failed'
) {
  logger.error(
    process.env.NODE_ENV === 'production'
      ? JSON.stringify({
          timestamp: new Date().toISOString(),
          level: 'error',
          msg,
        })
      : msg
  )
}

export function logStarted(port: number) {
  logger.info(
    process.env.NODE_ENV === 'production'
      ? JSON.stringify({
          timestamp: new Date().toISOString(),
          level: 'info',
          msg: 'server_started',
          port,
        })
      : `[server] http://localhost:${port} (development)`
  )
}
