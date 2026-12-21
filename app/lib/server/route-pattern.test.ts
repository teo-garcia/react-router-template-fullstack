import {
  normalizeRoutePath,
  resolveAssetPattern,
  resolveRoutePattern,
  type RouteManifest,
} from './route-pattern.ts'

const manifest: RouteManifest = {
  root: { id: 'root' },
  'routes/api.health': {
    id: 'routes/api.health',
    parentId: 'root',
    path: 'api/health',
  },
  'routes/api.v1': { id: 'routes/api.v1', parentId: 'root', path: 'api/v1/*' },
  'routes/task': { id: 'routes/task', parentId: 'root', path: 'tasks/:id' },
  'routes/index': { id: 'routes/index', parentId: 'root', index: true },
  'routes/not-found': { id: 'routes/not-found', parentId: 'root', path: '*' },
}

describe('resolveRoutePattern', () => {
  it('labels an id path with its route pattern, never the raw id', () => {
    expect(resolveRoutePattern(manifest, '/tasks/123')).toBe('/tasks/:id')
    expect(resolveRoutePattern(manifest, '/tasks/abc-9')).toBe('/tasks/:id')
  })

  it('labels static routes with their pattern', () => {
    expect(resolveRoutePattern(manifest, '/api/health')).toBe('/api/health')
  })

  it('labels every forwarded backend path with one bounded route', () => {
    for (const path of ['/api/v1/tasks', '/api/v1/tasks/42', '/api/v1/a/b/c']) {
      expect(resolveRoutePattern(manifest, path)).toBe('/api/v1/*')
    }
    expect(resolveRoutePattern(manifest, '/api/health')).toBe('/api/health')
  })

  it('labels the index route as /', () => {
    expect(resolveRoutePattern(manifest, '/')).toBe('/')
  })

  it('labels served catch-all requests with the /* pattern', () => {
    expect(resolveRoutePattern(manifest, '/no/such/path')).toBe('/*')
    expect(resolveRoutePattern(manifest, '/assets/app-abc123.js')).toBe('/*')
  })

  it('labels paths no route matches as unmatched', () => {
    const withoutCatchAll: RouteManifest = {
      root: { id: 'root' },
      'routes/api.health': {
        id: 'routes/api.health',
        parentId: 'root',
        path: 'api/health',
      },
    }
    expect(resolveRoutePattern(withoutCatchAll, '/no/such/path')).toBe(
      'unmatched'
    )
  })

  it('labels .data requests with their real route', () => {
    expect(resolveRoutePattern(manifest, '/api/health.data')).toBe(
      '/api/health'
    )
    expect(resolveRoutePattern(manifest, '/_root.data')).toBe('/')
    expect(resolveRoutePattern(manifest, '/tasks/123.data')).toBe('/tasks/:id')
  })

  it('normalizes trailing slashes the way the router does', () => {
    expect(resolveRoutePattern(manifest, '/api/health/')).toBe('/api/health')
    expect(resolveRoutePattern(manifest, '/tasks/123/')).toBe('/tasks/:id')
  })

  it('ignores query strings when given a bare pathname', () => {
    expect(resolveRoutePattern(manifest, '/tasks/123')).toBe('/tasks/:id')
  })

  it('joins nested route patterns', () => {
    const nested: RouteManifest = {
      root: { id: 'root' },
      org: { id: 'org', parentId: 'root', path: 'orgs/:orgId' },
      team: { id: 'team', parentId: 'org', path: 'teams/:teamId' },
      'not-found': { id: 'not-found', parentId: 'root', path: '*' },
    }
    expect(resolveRoutePattern(nested, '/orgs/7/teams/42')).toBe(
      '/orgs/:orgId/teams/:teamId'
    )
  })

  it('labels a nested index route with its parent pattern', () => {
    const nested: RouteManifest = {
      root: { id: 'root' },
      dashboard: { id: 'dashboard', parentId: 'root', path: 'dashboard' },
      'dashboard-index': {
        id: 'dashboard-index',
        parentId: 'dashboard',
        index: true,
      },
      'not-found': { id: 'not-found', parentId: 'root', path: '*' },
    }
    expect(resolveRoutePattern(nested, '/dashboard')).toBe('/dashboard')
  })

  it('handles an empty manifest', () => {
    expect(resolveRoutePattern({}, '/anything')).toBe('unmatched')
  })
})

describe('resolveAssetPattern', () => {
  it('labels hashed build assets with a bounded prefix pattern', () => {
    expect(resolveAssetPattern('/assets/app-abc123.js')).toBe('/assets/*')
    expect(resolveAssetPattern('/assets/nested/chunk.js')).toBe('/assets/*')
  })

  it('does not claim non-asset paths', () => {
    expect(resolveAssetPattern('/favicon.ico')).toBeUndefined()
    expect(resolveAssetPattern('/assets')).toBeUndefined()
    expect(resolveAssetPattern('/api/health')).toBeUndefined()
  })
})

describe('normalizeRoutePath', () => {
  it('mirrors React Router data-path normalization', () => {
    expect(normalizeRoutePath('/_root.data')).toBe('/')
    expect(normalizeRoutePath('/api/health.data')).toBe('/api/health')
    expect(normalizeRoutePath('/tasks/123.data')).toBe('/tasks/123')
    expect(normalizeRoutePath('/api/health/')).toBe('/api/health')
    expect(normalizeRoutePath('/')).toBe('/')
    expect(normalizeRoutePath('/api/health')).toBe('/api/health')
  })
})
