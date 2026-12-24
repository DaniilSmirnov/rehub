import * as Sentry from '@sentry/node'

// Wraps every model method in a Sentry span named after the method.
//
// Arguments are deliberately left out of the span: DB methods receive access
// tokens, e-mails, ADB keys and other user data that must not leave the
// installation. When Sentry is not initialised (no SENTRY_DSN), the model is
// returned unchanged so the wrapper costs nothing.
export default <T extends object>(model: T): T => {
    if (!Sentry.getClient()) {
        return model
    }

    const proxiedModel: Record<string, unknown> = {}
    for (const [method, value] of Object.entries(model)) {
        proxiedModel[method] = typeof value !== 'function'
            ? value
            : (...args: unknown[]) => Sentry.startSpan(
                {
                    op: 'dbapi',
                    name: method,
                    attributes: {'dbapi.args.count': args.length}
                },
                () => Reflect.apply(value, model, args)
            )
    }
    // Same keys, and each method keeps its signature: only the span is added
    return proxiedModel as T
}
