import { data } from 'react-router'

import { RouteNotFoundState } from '~/components/route-state/route-state'
import { siteMetadata } from '~/lib/seo'

export const loader = () => data(null, { status: 404 })

export default function NotFoundRoute() {
  return (
    <>
      <title>{`${siteMetadata.shortName} | Page not found`}</title>
      <RouteNotFoundState />
    </>
  )
}
