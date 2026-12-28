import { describe, expect, it } from 'vitest'

import { securityHeaders } from './security-headers.ts'

describe('securityHeaders', () => {
  it('restricts cross-origin access and browser permissions', () => {
    const headers = Object.fromEntries(securityHeaders)
    expect(headers['Cross-Origin-Opener-Policy']).toBe('same-origin')
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin')
    expect(headers['Permissions-Policy']).toBe(
      'camera=(), microphone=(), geolocation=(), browsing-topics=()'
    )
    expect(headers['Content-Security-Policy']).toContain("default-src 'self'")
    expect(headers['Content-Security-Policy']).toContain("object-src 'none'")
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
