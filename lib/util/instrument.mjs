import * as Sentry from '@sentry/node'

// Sentry is optional: without SENTRY_DSN nothing is initialised and the DB
// models are not wrapped (see lib/db/proxiedModel.ts).
const DSN = process.env.SENTRY_DSN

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
        ]
    })
    console.log(`Initialized sentry for environment: ${ENVIRONMENT}`)
    if (SAMPLE_RATE === 0) {
        console.warn('Warning: Sentry sample_rate is 0')
    }
}
