import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { securityHeaders } from './security-headers.ts'

describe('securityHeaders', () => {
  it('matches the headers configured in vercel.json', () => {
    const config = JSON.parse(
      readFileSync(new URL('../../../vercel.json', import.meta.url), 'utf8')
    ) as { headers: { headers: { key: string; value: string }[] }[] }
    const vercel = config.headers
      .flatMap((rule) => rule.headers)
      .map(({ key, value }) => [key, value] as const)

    expect(Object.fromEntries(securityHeaders)).toEqual(
      Object.fromEntries(vercel)
    )
  })

  it('denies framing and sniffing', () => {
    const headers = Object.fromEntries(securityHeaders)

    expect(headers['X-Frame-Options']).toBe('DENY')
    expect(headers['X-Content-Type-Options']).toBe('nosniff')
    expect(headers['Content-Security-Policy']).toContain(
      "frame-ancestors 'none'"
    )
  })
})
