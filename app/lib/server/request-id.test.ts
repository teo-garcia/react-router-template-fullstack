import { resolveRequestId } from './request-id.ts'

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

describe('resolveRequestId', () => {
  it('echoes a reasonable incoming request id', () => {
    expect(resolveRequestId('probe-1')).toBe('probe-1')
  })

  it('accepts the full allowed character set and length boundary', () => {
    const value = `${'aZ0._-'.repeat(21)}aB`
    expect(value).toHaveLength(128)
    expect(resolveRequestId(value)).toBe(value)
    expect(resolveRequestId('x')).toBe('x')
  })

  it.each([
    ['empty string', ''],
    ['too long', 'a'.repeat(129)],
    ['whitespace', 'probe 1'],
    ['slash', 'probe/1'],
    ['query characters', 'probe?1'],
    ['non-ascii', 'próbe'],
    ['header injection', 'probe\r\n1'],
  ])('generates a UUID for %s', (_label, value) => {
    expect(resolveRequestId(value)).toMatch(UUID_PATTERN)
  })

  it('generates a UUID when the header is missing or repeated', () => {
    expect(resolveRequestId(undefined)).toMatch(UUID_PATTERN)
    expect(resolveRequestId(['probe-1', 'probe-2'])).toMatch(UUID_PATTERN)
  })

  it('generates distinct ids', () => {
    expect(resolveRequestId(undefined)).not.toBe(resolveRequestId(undefined))
  })
})
