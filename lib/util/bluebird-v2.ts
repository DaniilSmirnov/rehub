import Bluebird from 'bluebird'

// Keep the v2-only API at the boundary: the installed @types targets v3.
export type ProgressPromise<T> = Bluebird<T> & {
    cancellable(): ProgressPromise<T>
    progressed(handler: (value: unknown) => void): ProgressPromise<T>
}
function isProgressPromise<T>(promise: Bluebird<T>): promise is ProgressPromise<T> {
    return 'cancellable' in promise && typeof promise.cancellable === 'function'
        && 'progressed' in promise && typeof promise.progressed === 'function'
}
export function defer<T = unknown>() {
    const resolver = Bluebird.defer<T>()
    const promise = resolver.promise
    const progress: unknown = Reflect.get(resolver, 'progress')
    if (!isProgressPromise(promise) || typeof progress !== 'function') {
        throw new Error('Bluebird v2 progress support is required')
    }
    return {
        promise,
        resolve: resolver.resolve.bind(resolver),
        reject: (reason?: unknown) => resolver.reject(reason),
        progress: (value?: unknown) => { Reflect.apply(progress, resolver, [value]) }
    }
}
export const settle = <T>(values: PromiseLike<T>[]) => Bluebird.all(values.map(value => Bluebird.resolve(value).reflect()))
