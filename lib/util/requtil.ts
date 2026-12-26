// Request body checks, with errors in the shape the UI already shows
// ({location, param, msg, value}, as express-validator 4 reported them).

export interface FieldError {
    location: 'body'
    param: string
    msg: string
    value: unknown
}

export class ValidationError extends Error {
    constructor(message: string, readonly errors: FieldError[]) {
        super(message)
        this.name = 'ValidationError'
    }
}

/** A check returns an error message, or null when the value is fine */
export type Check = (value: unknown) => string | null

const INVALID = 'Invalid value'

export const notEmpty: Check = value =>
    value === undefined || value === null || String(value) === '' ? INVALID : null

// The same rough shape check as validator's isEmail: something@domain.tld, no spaces
const EMAIL = /^[^\s@"(),:;<>[\]\\]+@[^\s@"(),:;<>[\]\\]+\.[^\s@"(),:;<>[\]\\.]{2,}$/

export const isEmail: Check = value =>
    typeof value === 'string' && value.length <= 254 && EMAIL.test(value) ? null : INVALID

/** Throws a ValidationError listing every field of the body that fails one of its checks */
export function validateBody(body: unknown, rules: Record<string, Check[]>): void {
    const source = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
    const errors: FieldError[] = []
    for (const [param, checks] of Object.entries(rules)) {
        const value = source[param]
        for (const check of checks) {
            const msg = check(value)
            if (msg) {
                errors.push({location: 'body', param, msg, value})
            }
        }
    }
    if (errors.length) {
        throw new ValidationError('validation error', errors)
    }
}

/** Runs at most `limit` handlers at once and queues the rest */
export const limit = <A extends unknown[]>(limit: number, handler: (...args: A) => Promise<unknown>) => {
    const queue: A[] = []
    let running = 0
    const maybeNext = () => {
        while (running < limit && queue.length) {
            running += 1
            // A rejection is the handler's to report; it must not stop the queue or escape
            handler(...queue.shift()!).then(done, done)
        }
    }
    const done = () => {
        running -= 1
        maybeNext()
    }
    return (...args: A) => {
        queue.push(args)
        maybeNext()
    }
}
