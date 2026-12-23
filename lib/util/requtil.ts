import Promise from 'bluebird'
import { Request } from 'express-serve-static-core'
import { ParsedQs } from 'qs'
import { NamedError } from './named-error.js'
class ValidationError extends NamedError {
    declare name: string
    declare errors: unknown


    constructor(message: string|undefined, errors: unknown) {
        super(message)
        this.errors = errors
    }

}

export const validate = function(req: Request<Record<string, string>,unknown,unknown,ParsedQs,Record<string,unknown>>, rules: () => void) {
    return new Promise(function(resolve, reject) {
        rules()
        let errors = req.validationErrors()
        if (!errors) {
            resolve()
        }
        else {
            reject(new ValidationError('validation error', errors))
        }
    })
}
export const limit = <Args extends unknown[]>(limit: number, handler: (...args: Args) => PromiseLike<unknown>) => {
    const queue: Args[] = []
    let running = 0
    const done = () => {running -= 1; maybeNext()}
    const maybeNext = () => {
        while (running < limit && queue.length) {
            running += 1
            globalThis.Promise.resolve(handler(...queue.shift()!)).finally(done)
        }
    }
    return (...args: Args): void => {queue.push(args); maybeNext()}
}

export { ValidationError }
