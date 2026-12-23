// Preloaded with `node --import` before any other module, so that instrumentation can patch
// http, express and mongodb when they load. It runs from the source tree, not the TypeScript
// build, hence plain JavaScript.
//
// Both are optional and independent:
// - Sentry: set SENTRY_DSN. Without it nothing is initialised and the DB models are not wrapped
//   (see lib/db/proxiedModel.ts).
// - OpenTelemetry: set OTEL_EXPORTER_OTLP_ENDPOINT (or OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) to
//   send traces over OTLP/HTTP to a collector, Jaeger, Tempo, ...
// With both, Sentry owns the tracer and the OTLP exporter is added to it, so every span goes to
// both.
import * as Sentry from '@sentry/node'

const DSN = process.env.SENTRY_DSN
const OTLP_ENDPOINT = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_ENDPOINT
const OTEL_ENABLED = !!OTLP_ENDPOINT && process.env.OTEL_SDK_DISABLED !== 'true'

// The unit name (`devicehub api`, `devicehub processor`, ...) makes a useful service name
const unitName = () => {
    const command = process.argv.slice(2).find(arg => !arg.startsWith('-'))
    return command ? `rehub-${command}` : 'rehub'
}

const otlpSpanProcessor = async() => {
    const {OTLPTraceExporter} = await import('@opentelemetry/exporter-trace-otlp-http')
    const {BatchSpanProcessor} = await import('@opentelemetry/sdk-trace-node')
    // The exporter reads OTEL_EXPORTER_OTLP_* (endpoint, headers, timeout) itself
    return new BatchSpanProcessor(new OTLPTraceExporter())
}

if (DSN) {
    const SAMPLE_RATE = Number(process.env.SENTRY_TRACES_SAMPLE_RATE) || 0
    const ENVIRONMENT = process.env.SENTRY_ENVIRONMENT || 'unset'
    // Query documents can hold tokens and personal data: opt in explicitly.
    const ENHANCED_DB = process.env.SENTRY_ENHANCED_DB_REPORTING === 'true'

    Sentry.init({
        dsn: DSN,
        environment: ENVIRONMENT,
        tracesSampleRate: SAMPLE_RATE,
        sendDefaultPii: false,
        integrations: [
            Sentry.mongoIntegration({
                enhancedDatabaseReporting: ENHANCED_DB
            })
        ],
        openTelemetrySpanProcessors: OTEL_ENABLED ? [await otlpSpanProcessor()] : []
    })
    console.log(`Initialized sentry for environment: ${ENVIRONMENT}`)
    if (SAMPLE_RATE === 0) {
        console.warn('Warning: Sentry sample_rate is 0')
    }
    if (OTEL_ENABLED) {
        console.log(`OpenTelemetry traces go to ${OTLP_ENDPOINT} along with Sentry (sampled by SENTRY_TRACES_SAMPLE_RATE)`)
    }
}
else if (OTEL_ENABLED) {
    // Lets the instrumentations patch ES modules (express, mongodb) as they are imported
    const {register} = await import('node:module')
    register('@opentelemetry/instrumentation/hook.mjs', import.meta.url)

    const {NodeTracerProvider, ParentBasedSampler, TraceIdRatioBasedSampler} = await import('@opentelemetry/sdk-trace-node')
    const {resourceFromAttributes} = await import('@opentelemetry/resources')
    const {registerInstrumentations} = await import('@opentelemetry/instrumentation')
    const {HttpInstrumentation} = await import('@opentelemetry/instrumentation-http')
    const {ExpressInstrumentation} = await import('@opentelemetry/instrumentation-express')
    const {MongoDBInstrumentation} = await import('@opentelemetry/instrumentation-mongodb')

    const ratio = process.env.OTEL_TRACES_SAMPLER_ARG === undefined ? 1 : Number(process.env.OTEL_TRACES_SAMPLER_ARG)
    const provider = new NodeTracerProvider({
        resource: resourceFromAttributes({
            'service.name': process.env.OTEL_SERVICE_NAME || unitName(),
        }),
        sampler: new ParentBasedSampler({root: new TraceIdRatioBasedSampler(Number.isFinite(ratio) ? ratio : 1)}),
        spanProcessors: [await otlpSpanProcessor()],
    })
    provider.register()
    registerInstrumentations({
        tracerProvider: provider,
        instrumentations: [
            new HttpInstrumentation(),
            new ExpressInstrumentation(),
            // Query values can hold tokens and personal data: only the shape of the query is kept
            new MongoDBInstrumentation({enhancedDatabaseReporting: false}),
        ],
    })
    // Sends the spans still in the batch when the process ends on its own
    process.once('beforeExit', () => provider.shutdown().catch(() => {}))
    console.log(`OpenTelemetry traces go to ${OTLP_ENDPOINT}`)
}
