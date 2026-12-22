import { Agent, createServer, get } from 'node:http'

import { logger } from './logger.ts'
import { closeConnectionsOnDrain, createGracefulShutdown } from './shutdown.ts'

describe('createGracefulShutdown', () => {
  it('drains in-flight requests before flushing tracing, then exits 0', async () => {
    const calls: string[] = []
    const exit = vi.fn()
    let finishDrain!: () => void
    const draining = new Promise<void>((resolve) => {
      finishDrain = resolve
    })
    const shutdown = createGracefulShutdown({
      drain: async () => {
        calls.push('drain')
        await draining
      },
      shutdownTracing: async () => {
        calls.push('tracing')
      },
      exit,
    })

    shutdown()
    await Promise.resolve()
    expect(calls).toEqual(['drain'])
    expect(exit).not.toHaveBeenCalled()
    finishDrain()
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0))
    expect(calls).toEqual(['drain', 'tracing'])
    expect(exit).toHaveBeenCalledTimes(1)
  })

  it('catches and logs tracing shutdown errors, then exits 0', async () => {
    const exit = vi.fn()
    const logError = vi.spyOn(logger, 'error').mockImplementation(() => {})
    const failure = new Error('exporter unreachable')
    const shutdown = createGracefulShutdown({
      drain: async () => {},
      shutdownTracing: async () => {
        throw failure
      },
      exit,
    })

    shutdown()
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0))
    expect(logError).toHaveBeenCalledWith('shutdown_failed')
    logError.mockRestore()
  })

  it('catches and logs drain errors, then exits 0', async () => {
    const exit = vi.fn()
    const logError = vi.spyOn(logger, 'error').mockImplementation(() => {})
    const failure = new Error('close failed')
    const shutdown = createGracefulShutdown({
      drain: async () => {
        throw failure
      },
      exit,
    })

    shutdown()
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0))
    expect(logError).toHaveBeenCalledWith('shutdown_failed')
    logError.mockRestore()
  })

  it('forces exit 1 when shutdown exceeds the bounded timeout', async () => {
    const exit = vi.fn()
    const shutdown = createGracefulShutdown({
      drain: () => new Promise<void>(() => {}),
      exit,
      timeoutMs: 10,
    })

    shutdown()
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
    expect(exit).toHaveBeenCalledTimes(1)
  })

  it('times out a stalled tracing flush with a clean exit', async () => {
    const exit = vi.fn()
    const shutdown = createGracefulShutdown({
      drain: async () => {},
      shutdownTracing: () => new Promise<void>(() => {}),
      tracingTimeoutMs: 10,
      exit,
    })

    shutdown()
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0))
    expect(exit).toHaveBeenCalledTimes(1)
  })
})

it('closes a busy keep-alive connection after its response finishes', async () => {
  const server = createServer()
  const beginDrain = closeConnectionsOnDrain(server)
  let finishResponse!: () => void
  let started!: () => void
  const requestStarted = new Promise<void>((resolve) => {
    started = resolve
  })
  server.on('request', (_req, res) => {
    finishResponse = () => res.end('done')
    started()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No port')
  const agent = new Agent({ keepAlive: true })
  const response = new Promise<string>((resolve, reject) => {
    get(`http://127.0.0.1:${address.port}`, { agent }, (res) => {
      let body = ''
      res.on('data', (chunk: Buffer) => {
        body += chunk.toString()
      })
      res.on('end', () => resolve(body))
    }).on('error', reject)
  })
  await requestStarted
  beginDrain()
  const closed = new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()))
    server.closeIdleConnections()
  })
  finishResponse()
  expect(await response).toBe('done')
  await Promise.race([
    closed,
    new Promise<never>((_resolve, reject) =>
      setTimeout(() => reject(new Error('drain stalled')), 1000)
    ),
  ])
  agent.destroy()
})
