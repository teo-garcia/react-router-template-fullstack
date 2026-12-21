import { forwardToBackend } from '~/lib/server/proxy'

import type { Route } from './+types/api.v1.$'

// Runtime proxy to API_BASE_URL (see app/lib/server/proxy.ts). A resource
// route (no UI): loaders answer GET/HEAD, actions answer every other method.
const handler = ({ request, params }: Route.LoaderArgs | Route.ActionArgs) =>
  forwardToBackend(request, (params['*'] ?? '').split('/'))

export const loader = handler
export const action = handler
