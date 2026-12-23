/** Shared base for errors matched by class in Bluebird catch handlers. */
export class NamedError extends Error {
    constructor(message?: string) {
        super(message)
        this.name = new.target.name
        Error.captureStackTrace(this, new.target)
    }
}
