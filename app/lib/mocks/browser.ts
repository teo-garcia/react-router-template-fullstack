import { setupWorker } from 'msw/browser'

import { logFailure } from '../server/logger'
import { handlers } from './handlers'

export const worker = setupWorker(...handlers)

let workerStartPromise: Promise<void> | undefined

const startMSWBrowser = async () => {
  await worker.start({
    onUnhandledRequest: 'bypass',
  })
}

export function initializeMSW() {
  workerStartPromise ??= startMSWBrowser().catch(() => {
    workerStartPromise = undefined
    logFailure('msw_browser_start_failed')
  })

  return workerStartPromise
}
