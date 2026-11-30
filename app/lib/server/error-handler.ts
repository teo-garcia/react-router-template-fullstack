import type { ErrorRequestHandler } from 'express'

import { REQUEST_ID_HEADER } from './request-id.ts'

/** Handle Express errors without exposing stack traces in production. */
export const createErrorHandler =
  (isProduction: boolean): ErrorRequestHandler =>
  (error: unknown, _req, res, next) => {
    // Keep four arguments so Express recognizes this as error middleware.
    void next
    const badRequest =
      error instanceof URIError ||
      (typeof error === 'object' &&
        error !== null &&
        'status' in error &&
        error.status === 400)

    if (!badRequest) {
      console.error(
        JSON.stringify({
          level: 'error',
          request_id: res.getHeader(REQUEST_ID_HEADER),
          message: error instanceof Error ? error.message : String(error),
          ...(!isProduction && error instanceof Error
            ? { stack: error.stack }
            : {}),
        })
      )
    }

    if (res.headersSent) {
      res.destroy()
      return
    }
    res.sendStatus(badRequest ? 400 : 500)
  }
