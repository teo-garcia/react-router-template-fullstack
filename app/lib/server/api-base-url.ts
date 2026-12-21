/**
 * Server-only. Base URL of the backend that /api/v1/* is forwarded to.
 * Read lazily so it is resolved at runtime, not baked into the build.
 * Returns undefined when unset; throws on a value that is not an http(s) URL.
 */
export const getApiBaseUrl = (
  value: string | undefined = process.env.API_BASE_URL
): URL | undefined => {
  const raw = value?.trim()
  if (!raw) return undefined

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('API_BASE_URL must be an absolute http(s) URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('API_BASE_URL must be an absolute http(s) URL')
  }
  return url
}
