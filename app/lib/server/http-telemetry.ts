import {
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
  type Tracer,
} from '@opentelemetry/api'
import {
  ATTR_HTTP_REQUEST_METHOD,
  ATTR_HTTP_RESPONSE_STATUS_CODE,
  ATTR_HTTP_ROUTE,
  ATTR_URL_PATH,
} from '@opentelemetry/semantic-conventions'
import type { NextFunction, Request, RequestHandler, Response } from 'express'

import { type HttpMetrics, METRICS_PATH, normalizeMethod } from './metrics.ts'
import { REQUEST_ID_HEADER, resolveRequestId } from './request-id.ts'
import { createRequestLogEntry, logRequest } from './request-log.ts'
import {
  REDIRECT_ROUTE,
  STATIC_ROUTE_PATTERN,
  UNMATCHED_ROUTE,
} from './route-pattern.ts'

/**
 * `res.locals` flag set right before the React Router handler runs. It lets
 * the telemetry middleware distinguish router responses from files served by
 * static asset handlers once the response finishes.
 */
export const ROUTER_HANDLED_LOCAL = 'telemetryRouterHandled'

/** `res.locals` flag set while a static asset handler owns the response. */
export const STATIC_SERVED_LOCAL = 'telemetryStaticServed'

/** `res.locals` flag set right before the metrics endpoint handler runs. */
export const METRICS_HANDLED_LOCAL = 'telemetryMetricsHandled'

export const markRouterHandled = (
  _req: Request,
  res: Response,
  next: NextFunction
): void => {
  res.locals[ROUTER_HANDLED_LOCAL] = true
  next()
}

export const markMetricsHandled = (
  _req: Request,
  res: Response,
  next: NextFunction
): void => {
  res.locals[METRICS_HANDLED_LOCAL] = true
  next()
}

/**
 * Wraps a static handler so `STATIC_SERVED_LOCAL` is true only while the
 * handler owns the response. Any fall-through (missing file, decode error,
 * directory redirect handled elsewhere) clears the flag, so unserved
 * responses are never mislabelled as served assets.
 */
export const markStaticServed =
  (serve: RequestHandler): RequestHandler =>
  (req, res, next) => {
    res.locals[STATIC_SERVED_LOCAL] = true
    serve(req, res, (err?: unknown) => {
      res.locals[STATIC_SERVED_LOCAL] = false
      next(err)
    })
  }

export type TelemetryOptions = {
  resolveRoute: (pathname: string) => string | Promise<string>
  resolveAssetRoute?: (pathname: string) => string | undefined
  isProduction: boolean
  metrics?: HttpMetrics
  tracer?: Tracer
}

/**
 * Wraps every response (static assets included) with a request id, a server
 * span, one request log line, and Prometheus observations. Requests to the
 * metrics endpoint itself are logged but never counted.
 *
 * Route labels: router responses use the matched route pattern (the served
 * catch-all keeps `/*`; `unmatched` means no route matched). Responses served
 * by static asset handlers use bounded asset labels (`/assets/*`,
 * `/static/*`). 3xx responses no route matched are `redirect`; any other
 * response nothing served (e.g. a 400 for a malformed path) is `unmatched`.
 */
export const createTelemetryMiddleware =
  ({
    resolveRoute,
    resolveAssetRoute,
    isProduction,
    metrics,
    tracer,
  }: TelemetryOptions) =>
  (req: Request, res: Response, next: NextFunction): void => {
    const requestId = resolveRequestId(req.headers[REQUEST_ID_HEADER])
    // Express builds the route handler's Fetch request from these headers.
    req.headers[REQUEST_ID_HEADER] = requestId
    res.setHeader(REQUEST_ID_HEADER, requestId)

    const startedAt = performance.now()
    const method = normalizeMethod(req.method)
    const pathname = req.path
    const assetRoute = resolveAssetRoute?.(pathname)

    void Promise.resolve()
      .then(() => resolveRoute(pathname))
      .catch(() => UNMATCHED_ROUTE)
      .then((matchedRoute) => {
        const finalRoute = () => {
          if (res.locals[METRICS_HANDLED_LOCAL]) return METRICS_PATH
          if (res.locals[ROUTER_HANDLED_LOCAL]) return matchedRoute
          const status = res.statusCode
          if (
            res.locals[STATIC_SERVED_LOCAL] &&
            (status < 300 || status === 304 || status >= 400)
          ) {
            return assetRoute ?? STATIC_ROUTE_PATTERN
          }
          if (status >= 300 && status < 400) return REDIRECT_ROUTE
          return UNMATCHED_ROUTE
        }

        let endSpan: ((status: number, route: string) => void) | undefined
        let completed = false
        const complete = (status: number) => {
          if (completed) return
          completed = true
          const durationMs = performance.now() - startedAt
          const route = finalRoute()
          endSpan?.(status, route)
          if (metrics && !res.locals[METRICS_HANDLED_LOCAL]) {
            metrics.observeRequest({ method, route, status }, durationMs / 1000)
          }
          logRequest(
            createRequestLogEntry({
              method,
              route,
              status,
              durationMs,
              requestId,
            }),
            isProduction
          )
        }
        res.once('finish', () => complete(res.statusCode))
        res.once('close', () => complete(499))
        // A development build may still be loading when the client leaves.
        if (res.destroyed) {
          complete(499)
          return
        }

        if (!tracer) {
          next()
          return
        }

        const initialRoute = assetRoute ?? matchedRoute
        const parentContext = propagation.extract(context.active(), req.headers)
        const span = tracer.startSpan(
          `${method} ${initialRoute}`,
          {
            kind: SpanKind.SERVER,
            attributes: {
              [ATTR_HTTP_REQUEST_METHOD]: method,
              [ATTR_HTTP_ROUTE]: initialRoute,
              [ATTR_URL_PATH]: pathname,
              'request.id': requestId,
            },
          },
          parentContext
        )

        endSpan = (status, route) => {
          if (route !== initialRoute) {
            span.updateName(`${method} ${route}`)
            span.setAttribute(ATTR_HTTP_ROUTE, route)
          }
          span.setAttribute(ATTR_HTTP_RESPONSE_STATUS_CODE, status)
          if (status >= 500) {
            span.setStatus({ code: SpanStatusCode.ERROR })
          }
          span.end()
        }

        context.with(trace.setSpan(parentContext, span), () => next())
      })
  }
