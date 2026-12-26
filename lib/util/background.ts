import type {Log} from './logger.js'
import {errorMessage} from './validation.js'

// Runs work nobody waits for. A rejection is logged instead of escaping as an
// unhandled rejection, which would take the whole unit down: a Mongo hiccup
// under load must cost one write, not the process.
export const background = (log: Log, what: string, work: PromiseLike<unknown> | unknown): void => {
    Promise.resolve(work).catch((err: unknown) => log.error('%s failed: %s', what, errorMessage(err)))
}
