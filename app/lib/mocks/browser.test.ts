import { expect, test, vi } from 'vitest'

const { setupWorker, startWorker } = vi.hoisted(() => {
  const startWorker = vi.fn().mockResolvedValue(undefined)

  return {
    setupWorker: vi.fn(() => ({ start: startWorker })),
    startWorker,
  }
})

vi.mock('msw/browser', () => ({ setupWorker }))

import { logger } from '../server/logger'
import { initializeMSW } from './browser'

test('initializeMSW reports startup failure safely and deduplicates retries', async () => {
  expect(setupWorker).toHaveBeenCalledOnce()
  expect(setupWorker.mock.calls[0]).toHaveLength(1)

  const error = vi.spyOn(logger, 'error').mockImplementation(() => {})
  startWorker.mockRejectedValueOnce(new Error('private-marker'))
  await initializeMSW()
  expect(error).toHaveBeenCalledWith('msw_browser_start_failed')
  error.mockRestore()
  startWorker.mockClear()

  await Promise.all([initializeMSW(), initializeMSW()])

  expect(startWorker).toHaveBeenCalledOnce()
  expect(startWorker).toHaveBeenCalledWith({
    onUnhandledRequest: 'bypass',
  })
})
