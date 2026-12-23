import * as Sentry from '@sentry/node'

// ----------------------------------Proxy all methods for Sentry error tracing---------------------------------------//

const STRIP_COMMENTS = /((\/\/.*$)|(\/\*[\s\S]*?\*\/))/mg
const ARGUMENT_NAMES = /([^\s,]+)/g

// TODO: argument names can be simplified after build
function getArgumentsNames(fn: Function) {
    const fnStr = fn.toString().replace(STRIP_COMMENTS, '')
    let result = fnStr.slice(fnStr.indexOf('(') + 1, fnStr.indexOf(')')).match(ARGUMENT_NAMES)
    return result || []
}

function getAddedAttributes(fn: Function, args: unknown[]): Record<string, string | number | boolean> {
    const attributes: Record<string, string | number | boolean> = {}
    getArgumentsNames(fn).forEach((name, index) => {
        const value = args[index]
        if (value === undefined) {return}
        attributes[`dbapi.${name}`] = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
            ? value : String(value)
    })
    return attributes
}

export default <T extends object>(model: T): T => new Proxy(model, {
    get(target, property, receiver) {
        const method: unknown = Reflect.get(target, property, receiver)
        if (typeof method !== 'function') {return method}
        return new Proxy(method, {
            apply(fn, _thisArg, args: unknown[]) {
                return Sentry.startSpan({
                    op: 'dbapi', name: String(property), attributes: getAddedAttributes(fn, args)
                }, () => Reflect.apply(fn, target, args))
            }
        })
    }
})
