import type { ErrorRequestHandler } from 'express'

/** Completion logging owns failures too. Never serialize the exception. */
export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  _req,
  res,
  next
) => {
  // Keep four arguments so Express recognizes this as error middleware.
  void next
  const badRequest =
    error instanceof URIError ||
    (typeof error === 'object' &&
      error !== null &&
      'status' in error &&
      error.status === 400)

  if (res.headersSent) {
    res.destroy()
    return
  }
  res.sendStatus(badRequest ? 400 : 500)
}
