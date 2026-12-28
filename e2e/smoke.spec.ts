import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

import { expect, type Page, test } from '@playwright/test'

import { securityHeaders } from '../app/lib/server/security-headers'

const axeSource = readFileSync(
  createRequire(join(process.cwd(), 'package.json')).resolve(
    'axe-core/axe.min.js'
  ),
  'utf8'
)

type AxeResults = {
  violations: {
    id: string
    impact: string | null
    nodes: { target: unknown }[]
  }[]
}

// Evaluated in the page so the page CSP stays unchanged.
const seriousViolations = async (page: Page) => {
  await page.evaluate(axeSource)
  const results = await page.evaluate<AxeResults>(() =>
    (
      globalThis as unknown as { axe: { run: () => Promise<AxeResults> } }
    ).axe.run()
  )
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({
      id: v.id,
      impact: v.impact,
      targets: v.nodes.map((n) => n.target),
    }))
}

test('home page loads', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle(/Home/)
})

test('the server applies security headers to pages, API responses and errors', async ({
  request,
}) => {
  for (const path of ['/', '/api/health', '/this-page-does-not-exist']) {
    const response = await request.get(path)
    for (const [name, value] of securityHeaders) {
      expect(response.headers()[name.toLowerCase()], path).toBe(value)
    }
  }
})

for (const colorScheme of ['light', 'dark'] as const) {
  for (const [name, path] of [
    ['home', '/'],
    ['not-found', '/this-page-does-not-exist'],
  ] as const) {
    test(`${name} page has no serious accessibility violations (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme })
      await page.goto(path)
      await expect(page.locator('#main-content')).toBeVisible()
      expect(await seriousViolations(page)).toEqual([])
    })
  }
}
