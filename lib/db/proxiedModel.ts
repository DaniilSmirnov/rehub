import * as Sentry from '@sentry/node'

// Wraps every model method in a Sentry span named after the method.
//
// Arguments are deliberately left out of the span: DB methods receive access
// tokens, e-mails, ADB keys and other user data that must not leave the
// installation. When Sentry is not initialised (no SENTRY_DSN), the model is
// returned unchanged so the wrapper costs nothing.
export default <T extends Record<string, any>>(model: T): T => {
    if (!Sentry.getClient()) {
        return model
    }

    return Object.keys(model).reduce((proxiedModel, method) => {
        if (typeof model[method] !== 'function') {
            proxiedModel[method] = model[method]
            return proxiedModel
        }

        proxiedModel[method] = (...args: any[]) => Sentry.startSpan(
            {
                op: 'dbapi',
                name: method,
                attributes: {'dbapi.args.count': args.length}
            },
            () => model[method](...args)
        )
        return proxiedModel
    }, {} as any) as T
}
