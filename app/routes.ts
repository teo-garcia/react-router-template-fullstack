import { index, route, type RouteConfig } from '@react-router/dev/routes'

export default [
  route('api/health', './routes/api.health.ts'),
  route('api/v1/*', './routes/api.v1.$.ts'),
  index('./routes/index.tsx'),
  route('*', './routes/not-found.tsx'),
] satisfies RouteConfig
