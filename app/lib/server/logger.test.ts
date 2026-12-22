import { logFailure, logger, logStarted } from './logger.ts'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it('reports startup and shutdown safely in production', () => {
  vi.stubEnv('NODE_ENV', 'production')
  const info = vi.spyOn(logger, 'info').mockImplementation(() => {})
  const error = vi.spyOn(logger, 'error').mockImplementation(() => {})
  logStarted(3000)
  logFailure('startup_failed')
  logFailure('shutdown_failed')
  expect(JSON.parse(String(info.mock.calls[0]?.[0]))).toEqual({
    timestamp: expect.any(String),
    level: 'info',
    msg: 'server_started',
    port: 3000,
  })
  expect(error.mock.calls.map(([line]) => JSON.parse(String(line)))).toEqual(
    ['startup_failed', 'shutdown_failed'].map((msg) => ({
      timestamp: expect.any(String),
      level: 'error',
      msg,
    }))
  )
})
