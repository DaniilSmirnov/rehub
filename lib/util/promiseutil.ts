import { defer } from './bluebird-v2.js'
export const periodicNotify = function<T>(promise: PromiseLike<T>, interval: number | undefined) {
    const resolver = defer<T>()
    const timer = setInterval(() => resolver.progress(), interval)
    promise.then(value => {
        clearInterval(timer)
        resolver.resolve(value)
    }, (error: unknown) => {
        clearInterval(timer)
        resolver.reject(error)
    })
    return resolver.promise
}
export const sleep = function(timeout: number|undefined) {
    let promise = defer<void>()
    setTimeout(() => promise.resolve(), timeout)
    return promise.promise
}
