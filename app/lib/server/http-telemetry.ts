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
import type { NextFunction, Request, Response } from 'express'

import { type HttpMetrics, METRICS_PATH, normalizeMethod } from './metrics.ts'
import { REQUEST_ID_HEADER, resolveRequestId } from './request-id.ts'
import { createRequestLogEntry, logRequest } from './request-log.ts'
import { STATIC_ROUTE_PATTERN, UNMATCHED_ROUTE } from './route-pattern.ts'

/**
 * `res.locals` flag set right before the React Router handler runs. It lets
 * the telemetry middleware distinguish router responses from files served by
 * static asset handlers once the response finishes.
 */
export const ROUTER_HANDLED_LOCAL = 'telemetryRouterHandled'

export const markRouterHandled = (
  _req: Request,
  res: Response,
  next: NextFunction
): void => {
  res.locals[ROUTER_HANDLED_LOCAL] = true
  next()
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
 * catch-all keeps `/*`; `unmatched` means no route matched); responses served
 * by static asset handlers use bounded asset labels (`/assets/*`,
 * `/static/*`).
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
          if (pathname === METRICS_PATH) return METRICS_PATH
          return res.locals[ROUTER_HANDLED_LOCAL]
            ? matchedRoute
            : (assetRoute ?? STATIC_ROUTE_PATTERN)
        }

        res.once('finish', () => {
          const durationMs = performance.now() - startedAt
          const status = res.statusCode
          const route = finalRoute()
          if (metrics && pathname !== METRICS_PATH) {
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
        })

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

        let spanEnded = false
        const endSpan = () => {
          if (spanEnded) return
          spanEnded = true
          const route = finalRoute()
          if (route !== initialRoute) {
            span.updateName(`${method} ${route}`)
            span.setAttribute(ATTR_HTTP_ROUTE, route)
          }
          span.setAttribute(ATTR_HTTP_RESPONSE_STATUS_CODE, res.statusCode)
          if (res.statusCode >= 500) {
            span.setStatus({ code: SpanStatusCode.ERROR })
          }
          span.end()
        }
        res.once('finish', endSpan)
        res.once('close', endSpan)

        context.with(trace.setSpan(parentContext, span), () => next())
      })
  }
