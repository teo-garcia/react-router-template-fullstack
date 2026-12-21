# React Router app

Started from
[`react-router-template-fullstack`](https://github.com/teo-garcia/react-router-template-fullstack).
Setup, commands, and settings are in the README.

## Done means

- `pnpm check` passes. The browser tests need Chromium once:
  `pnpm exec playwright install chromium`.
- `pnpm test:e2e` passes after a visual or routing change. It runs axe on the
  home and not-found pages in light and dark; add each new page to that list.

## Gotchas

- `schema.d.ts` is generated from a backend's API document. After the backend
  changes, run `pnpm api:types`; types in `types.ts` follow from it.
- The browser calls `/api/v1` on this app, which forwards it to `API_BASE_URL`.
  Cookies and authorization are deliberately not forwarded; decide that when the
  project adds login.
- A new external script, font, image, or API host must be added to both
  `app/lib/server/security-headers.ts` and `vercel.json`. A test keeps them
  equal.
- `server.ts` is the real server in development and production. Node runs it
  directly, so it and its imports need `.ts` extensions and syntax that can be
  stripped: no enums, namespaces, or parameter properties.
- Run `pnpm lint:ts` after adding a route; it also generates the route types.
