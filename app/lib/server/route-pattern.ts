import { matchRoutes, type RouteObject } from 'react-router'

export type RouteManifestEntry = {
  id: string
  parentId?: string
  path?: string
  index?: boolean
}

export type RouteManifest = Record<string, RouteManifestEntry | undefined>

export const UNMATCHED_ROUTE = 'unmatched'

/** Bounded label for 3xx responses no route matched (e.g. directory redirects). */
export const REDIRECT_ROUTE = 'redirect'

/** Bounded label for hashed build assets served under `/assets/`. */
export const ASSETS_ROUTE_PATTERN = '/assets/*'

/** Bounded label for any other file served by a static asset handler. */
export const STATIC_ROUTE_PATTERN = '/static/*'

export const resolveAssetPattern = (pathname: string): string | undefined =>
  pathname.startsWith('/assets/') ? ASSETS_ROUTE_PATTERN : undefined

/**
 * Mirrors React Router's server URL normalization (default future flags,
 * basename `/`): `/_root.data` becomes `/`, other `.data` suffixes are
 * stripped, and trailing slashes are removed before matching.
 */
export const normalizeRoutePath = (pathname: string): string => {
  let normalized = pathname
  if (normalized === '/_root.data') {
    normalized = '/'
  } else if (normalized.endsWith('.data')) {
    normalized = normalized.replace(/\.data$/, '')
  }
  if (normalized !== '/' && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1)
  }
  return normalized
}

const toMatchableRoutes = (manifest: RouteManifest): RouteObject[] => {
  const nodes = new Map<string, RouteObject>()
  for (const entry of Object.values(manifest)) {
    if (!entry) continue
    nodes.set(
      entry.id,
      entry.index
        ? { id: entry.id, index: true, path: entry.path }
        : { id: entry.id, index: false, path: entry.path }
    )
  }

  const children = new Map<string, RouteObject[]>()
  const roots: RouteObject[] = []
  for (const entry of Object.values(manifest)) {
    if (!entry) continue
    const node = nodes.get(entry.id)
    if (!node) continue
    if (entry.parentId && nodes.has(entry.parentId)) {
      const siblings = children.get(entry.parentId) ?? []
      siblings.push(node)
      children.set(entry.parentId, siblings)
    } else {
      roots.push(node)
    }
  }
  for (const [parentId, kids] of children) {
    const parent = nodes.get(parentId)
    if (parent && !parent.index) {
      parent.children = kids
    }
  }
  return roots
}

/**
 * Resolves the matched route PATTERN (e.g. `/tasks/:id`) for a pathname.
 * Labels stay bounded: patterns come only from the route manifest, never
 * from the raw request path. A served catch-all keeps its `/*` pattern;
 * `unmatched` is reserved for paths no route matches at all.
 */
export const resolveRoutePattern = (
  manifest: RouteManifest,
  pathname: string
): string => {
  // Avoid React Router's warning for invalid escape sequences; Express will
  // reject the malformed request and telemetry should label it unmatched.
  try {
    decodeURI(pathname)
  } catch {
    return UNMATCHED_ROUTE
  }
  const matches = matchRoutes(
    toMatchableRoutes(manifest),
    normalizeRoutePath(pathname)
  )
  const leaf = matches?.[matches.length - 1]
  if (!leaf) return UNMATCHED_ROUTE

  const segments = matches
    .map((match) => match.route.path)
    .filter((path): path is string => Boolean(path))
  const pattern = `/${segments.join('/')}`.replace(/\/+/g, '/')
  return pattern === '/' ? '/' : pattern.replace(/\/$/, '')
}
