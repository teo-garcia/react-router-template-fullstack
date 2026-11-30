import { context, propagation, trace, type Tracer } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import {
  defaultResource,
  resourceFromAttributes,
} from '@opentelemetry/resources'
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace'
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions'

export const DEFAULT_SERVICE_NAME = 'react-router-template-fullstack'

export type Tracing = {
  tracer: Tracer
  shutdown: () => Promise<void>
}

/** Traces are opt-in: only `OTEL_ENABLED=true` starts the SDK. */
export const isTracingEnabled = (value: string | undefined): boolean =>
  value?.trim().toLowerCase() === 'true'

/**
 * Starts the OpenTelemetry trace SDK with the OTLP/HTTP exporter. The
 * exporter reads the standard `OTEL_EXPORTER_OTLP_ENDPOINT` environment
 * variable; when no collector is reachable, exports fail silently in the
 * background and the app keeps serving normally.
 */
export const initTracing = ({
  enabled,
  serviceName,
}: {
  enabled: boolean
  serviceName?: string
}): Tracing | undefined => {
  if (!enabled) return undefined

  const name = serviceName?.trim() || DEFAULT_SERVICE_NAME
  const provider = new TracerProvider({
    resource: defaultResource().merge(
      resourceFromAttributes({ [ATTR_SERVICE_NAME]: name })
    ),
    spanProcessors: [
      new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }),
    ],
  })

  const contextManager = new AsyncLocalStorageContextManager()
  contextManager.enable()
  context.setGlobalContextManager(contextManager)
  propagation.setGlobalPropagator(new W3CTraceContextPropagator())
  trace.setGlobalTracerProvider(provider)

  return {
    tracer: trace.getTracer(name),
    shutdown: () => provider.shutdown(),
  }
}
