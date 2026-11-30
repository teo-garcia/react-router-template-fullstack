import { randomUUID } from 'node:crypto'

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/

export const REQUEST_ID_HEADER = 'x-request-id'

/**
 * Echoes a caller-provided request id when it is a reasonable value
 * (1-128 chars of [A-Za-z0-9._-]); otherwise generates a UUID.
 */
export const resolveRequestId = (
  value: string | string[] | undefined
): string => {
  if (typeof value === 'string' && REQUEST_ID_PATTERN.test(value)) {
    return value
  }
  return randomUUID()
}
