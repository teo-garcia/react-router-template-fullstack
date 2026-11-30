import { createGracefulShutdown } from './shutdown.ts'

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
    const logError = vi.fn()
    const failure = new Error('exporter unreachable')
    const shutdown = createGracefulShutdown({
      drain: async () => {},
      shutdownTracing: async () => {
        throw failure
      },
      exit,
      logError,
    })

    shutdown()
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0))
    expect(logError).toHaveBeenCalledWith(failure)
  })

  it('catches and logs drain errors, then exits 0', async () => {
    const exit = vi.fn()
    const logError = vi.fn()
    const failure = new Error('close failed')
    const shutdown = createGracefulShutdown({
      drain: async () => {
        throw failure
      },
      exit,
      logError,
    })

    shutdown()
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0))
    expect(logError).toHaveBeenCalledWith(failure)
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

  it('ignores repeated signals', async () => {
    const exit = vi.fn()
    let drains = 0
    const shutdown = createGracefulShutdown({
      drain: async () => {
        drains += 1
      },
      exit,
    })

    shutdown()
    shutdown()
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0))
    expect(drains).toBe(1)
  })
})
