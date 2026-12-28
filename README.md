<div align="center">

# React Router Template Fullstack

**Production-ready React Router starter with Vite, TypeScript, and modern
testing**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node-24+-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![pnpm](https://img.shields.io/badge/pnpm-11+-F69220?logo=pnpm&logoColor=white)](https://pnpm.io)
[![React Router](https://img.shields.io/badge/React_Router-7-CA4245?logo=react-router&logoColor=white)](https://reactrouter.com)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vite.dev)

Part of the [@teo-garcia/stack](https://github.com/teo-garcia/stack) ecosystem

</div>

---

## Features

| Category          | Technologies                                                    |
| ----------------- | --------------------------------------------------------------- |
| **Framework**     | React Router 7 with explicit routes in `app/routes.ts`          |
| **Bundler**       | Vite 8 for fast builds and HMR                                  |
| **UI**            | React 19, Tailwind CSS 4, Lucide Icons                          |
| **Data**          | TanStack Query for server state                                 |
| **Type Safety**   | TypeScript with strict mode                                     |
| **Testing**       | Vitest, Testing Library, Playwright, MSW                        |
| **Observability** | Prometheus metrics, request IDs, structured logs, OpenTelemetry |
| **Code Quality**  | ESLint, Prettier, Husky, lint-staged                            |

---

## Requirements

- Node.js 24+
- pnpm 11+

---

## Quick Start

```bash
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev
```

The app starts on `http://localhost:3000`.

### Development with Docker Compose

Run `docker compose up --build` to start the app on its own. The home page and
`/api/health` work without a backend. For API forwarding, set `API_BASE_URL` to
an address reachable from the container, such as
`http://host.docker.internal:3001` for a host backend on Docker Desktop.

Use `APP_PORT=3100 docker compose up --build` for `http://localhost:3100`.
Compose uses `APP_PORT`, then `PORT`, then 3000. The app listens on 3000 inside
the container. With a numeric host port, `VITE_PUBLIC_URL` defaults to
`http://localhost:<port>`. To bind to loopback, set the matching public URL
explicitly.

```bash
APP_PORT=127.0.0.1:3100 VITE_PUBLIC_URL=http://127.0.0.1:3100 docker compose up --build
```

When upgrading, comment out the old `APP_PORT` default in `.env` to use the
`PORT` fallback. For an automatic public URL with a numeric port, comment out
the old `VITE_PUBLIC_URL` default. If the previous database and Redis services
are unused, run `docker compose down` with the old file before upgrading. This
preserves their named volumes.

---

Run `make help` to list the available shortcuts for the pnpm scripts.

---

## Scripts

| Command             | Description                            |
| ------------------- | -------------------------------------- |
| `pnpm dev`          | Start development server               |
| `pnpm build`        | Create production build                |
| `pnpm start`        | Run production server                  |
| `pnpm test`         | Run unit tests                         |
| `pnpm test:browser` | Run browser tests                      |
| `pnpm test:e2e`     | Run Playwright E2E tests               |
| `pnpm coverage`     | Run tests with coverage                |
| `pnpm check`        | Run lint, typecheck, format, and tests |
| `pnpm lint:es`      | Lint and fix with ESLint               |
| `pnpm lint:ts`      | TypeScript type checking               |
| `pnpm api:types`    | Regenerate API types from the backend  |
| `pnpm format`       | Format with Prettier                   |

---

## Project Structure

| Path              | Purpose                                                 |
| ----------------- | ------------------------------------------------------- |
| `app/`            | Application source                                      |
| `app/routes.ts`   | Route registration                                      |
| `app/routes/`     | Page and resource route modules                         |
| `app/components/` | Shared UI components                                    |
| `app/lib/`        | Configuration and utilities                             |
| `app/lib/server/` | Server-only code (telemetry, backend forwarding)        |
| `app/root.tsx`    | Root layout                                             |
| `server.ts`       | Custom server entry (dev and production) with telemetry |
| `public/`         | Static assets                                           |
| `e2e/`            | Playwright E2E tests                                    |

---

## Connecting a Backend

Any backend template that serves `/api/v1/tasks` can be used (Nest, Spring, Gin,
FastAPI, ...). Set the server-only `API_BASE_URL` and the browser keeps calling
same-origin `/api/v1/*`:

```bash
# in the backend: run it on another port (Nest, Spring and Gin default to 3000)
PORT=3001 pnpm start        # or the backend's equivalent

# in this app
API_BASE_URL=http://localhost:3001 pnpm dev
```

`app/routes/api.v1.$.ts` forwards the method, query, body, `content-type`,
`accept`, `x-request-id` and `x-forwarded-for` to `API_BASE_URL` at runtime,
never forwards cookies, and only targets `API_BASE_URL`. Bodies over 1 MiB are
refused. It answers with the standard error envelope: `503` when `API_BASE_URL`
is unset, `502` when the backend is unreachable or redirects, `504` after a 10 s
timeout. The forwarding code is in `app/lib/server/proxy.ts`; `/api/health` and
`/api/metrics` are not forwarded, and metrics count every forwarded request
under the single route `/api/v1/*`.

The client in `app/lib/api/client.ts` unwraps the success envelope and throws
`ApiError` (status, message, request id and `errors`, a map of field name to
list of messages, as a 422 sends it); `useTasks` and `useCreateTask` in
`app/lib/hooks/use-tasks.ts` wrap it with TanStack Query. There is no
authentication.

`x-forwarded-for` is passed through as received. Behind a reverse proxy that
appends the client address, set `TRUST_PROXY_HOPS=1` in the backend so rate
limits follow each client; otherwise the backend sees every user as this server.

The API types in `app/lib/api/schema.d.ts` are generated from the backend's
OpenAPI document and are never edited by hand. `app/lib/api/types.ts` reads them
by path, so they work with any backend. After the API changes, regenerate them
with the backend running (or from a saved file) and commit the result:

```bash
API_BASE_URL=http://localhost:3001 pnpm api:types
API_SPEC=./openapi.json pnpm api:types
```

---

## Route States

React Router framework conventions own route-state wiring:

| File                                     | Purpose                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------- |
| `app/root.tsx`                           | Root `ErrorBoundary`, `HydrateFallback`, and pending navigation indicator |
| `app/routes/not-found.tsx`               | Catch-all unmatched route UI                                              |
| `app/routes.ts`                          | Registers the index, health, API and catch-all routes                     |
| `app/components/route-state/route-state` | Shared local state UI                                                     |

---

## Observability

`server.ts` is the custom server entry for both `pnpm dev` (Vite middleware
mode) and `pnpm start` (production build). It wraps every response with
telemetry while keeping React Router's request handling untouched:

- **Metrics**: `GET /api/metrics` serves Prometheus text format
  (`text/plain; version=0.0.4`) via `prom-client`, including default Node
  process metrics. `http_requests_total` (counter) and
  `http_request_duration_seconds` (histogram) use the labels `method`, `route`,
  and `status`. `route` is the matched route pattern (e.g. `/api/health`,
  `/tasks/:id`), never a raw path with ids. Served static assets use bounded
  labels (`/assets/*` for hashed build assets, `/static/*` for other files), and
  the served catch-all keeps its `/*` pattern; `route="unmatched"` is reserved
  for requests no route or asset handler serves. Scrapes of `/api/metrics`
  itself are not counted.
- **Request IDs**: a valid incoming `x-request-id` (1-128 chars of
  `[A-Za-z0-9._-]`) is echoed; otherwise a UUID is generated. Every response
  carries the `x-request-id` header.
- **Logs**: one JSON line per request in production (`timestamp`, `level`,
  `msg: "request"`, `method`, `route`, `status`, `duration_ms`, `request_id`);
  human-readable in development. Collect stdout and stderr. Client disconnects
  log status 499, 4xx responses use warn and 5xx responses use error.
- **Traces**: when `OTEL_ENABLED=true`, the OpenTelemetry SDK exports server
  request spans over OTLP/HTTP. The app starts and serves normally even when no
  collector is running.

| Variable                      | Default                           | Purpose                                          |
| ----------------------------- | --------------------------------- | ------------------------------------------------ |
| `METRICS_ENABLED`             | `true`                            | Set to `false` to make `/api/metrics` return 404 |
| `OTEL_ENABLED`                | `false`                           | Set to `true` to start the trace SDK             |
| `OTEL_SERVICE_NAME`           | `react-router-template-fullstack` | Service name attached to spans                   |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://localhost:4318`           | OTLP/HTTP collector endpoint (standard variable) |

---

## Security Headers

`app/lib/server/security-headers.ts` is the header baseline: Content Security
Policy, Cross-Origin-Opener-Policy, Permissions-Policy, Referrer-Policy,
X-Content-Type-Options, and X-Frame-Options. `server.ts` sends them on every
response (pages, assets, API, errors), and a unit test keeps them identical to
`vercel.json`, which applies them on Vercel.

HSTS is intentionally deployment-owned because TLS termination and domain
preload policy belong to the hosting layer.

`pnpm test:e2e` also runs an axe-core accessibility check (serious and critical
violations fail) on the home and not-found pages in light and dark mode.

---

## Shared Configs

| Package                              | Role                |
| ------------------------------------ | ------------------- |
| `@teo-garcia/eslint-config-shared`   | ESLint rules        |
| `@teo-garcia/prettier-config-shared` | Prettier formatting |
| `@teo-garcia/tsconfig-shared`        | TypeScript settings |
| `@teo-garcia/vitest-config-shared`   | Test configuration  |

---

## Related Templates

| Template                    | Description                 |
| --------------------------- | --------------------------- |
| `next-template-fullstack`   | Next.js full-stack template |
| `nest-template-monolith`    | NestJS backend              |
| `fastapi-template-monolith` | FastAPI backend             |

---

## License

MIT

---

<div align="center">
  <sub>Built by <a href="https://github.com/teo-garcia">teo-garcia</a></sub>
</div>
