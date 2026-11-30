import { render } from '~/lib/test/render'

import NotFoundRoute, { loader } from './not-found'

test('not-found loader responds 404 with null data', () => {
  const result = loader()

  expect(result).toMatchObject({ data: null, init: { status: 404 } })
})

test('not-found route keeps its UI', () => {
  const { getByRole } = render(<NotFoundRoute />)

  expect(getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  expect(getByRole('link', { name: 'Return home' })).toHaveAttribute(
    'href',
    '/'
  )
})
