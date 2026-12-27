import {AsyncLocalStorage} from 'node:async_hooks'
import type {ClientSession, Db, MongoClient, TransactionOptions} from 'mongodb'

// Group, user and device-group writes run in MongoDB transactions. The session travels with the
// async call chain, so model code keeps calling `db.groups.updateOne(...)`: the collections
// handed out by `db` add the session of the running transaction to every operation (see
// db/index.ts). A function that is already inside a transaction joins it, so model functions
// compose: deleteUserGroup → returnDevicesToRoot → addOriginGroupDevice is one transaction.

interface TransactionContext {
    session: ClientSession
    // Writes started without an await (an outbox entry from a sync call site) must land before
    // the commit, or they would run outside the transaction once it has ended
    pending: Promise<unknown>[]
    afterCommit: (() => void)[]
}

const storage = new AsyncLocalStorage<TransactionContext>()
let getDb: (() => Promise<Db>) | undefined

const options: TransactionOptions = {
    readPreference: 'primary',
    readConcern: {level: 'snapshot'},
    writeConcern: {w: 'majority'},
}

/** Called once by db/index.ts: transactions start sessions on the client of its database. */
export const bindDb = (provider: () => Promise<Db>) => {
    getDb = provider
}

const activeContext = () => {
    const context = storage.getStore()
    // Work that escaped the transaction (left running after its commit) must not use an ended session
    return context?.session.inTransaction() && !context.session.hasEnded ? context : undefined
}

/** The session of the transaction the caller runs in, if any. */
export const currentSession = (): ClientSession | undefined => activeContext()?.session

export const inTransaction = () => !!activeContext()

/**
 * Runs `work` in a transaction, or in the caller's transaction when there is one. MongoDB
 * retries a transaction that hit a write conflict, so `work` may run more than once: it must
 * not have effects outside the database (send them through the outbox instead).
 */
export const withTransaction = async<T>(work: () => Promise<T>): Promise<T> => {
    if (activeContext()) {
        return work()
    }
    if (!getDb) {
        throw new Error('Database is not bound')
    }

    const db = await getDb()
    // A Db keeps its client, though the driver's types do not say so
    const session = (db as Db & {client: MongoClient}).client.startSession()
    const context: TransactionContext = {session, pending: [], afterCommit: []}
    try {
        let result: T | undefined
        await session.withTransaction(async() => {
            context.pending = []
            context.afterCommit = []
            // The first operation of a transaction starts it on the server. Model code runs
            // operations concurrently (Promise.all), and driver 7 then sends startTransaction
            // with each of them, which the server refuses: start it with one read first
            await db.collection<{_id: string}>('leases').findOne({_id: '__transaction'}, {session})
            result = await storage.run(context, async() => {
                const value = await work()
                // A pending write can queue another one: drain until nothing is left
                while (context.pending.length) {
                    const batch = context.pending.splice(0)
                    await Promise.all(batch)
                }
                return value
            })
        }, options)
        for (const callback of context.afterCommit) {
            try {
                callback()
            }
            catch {
                // A notification hook must not undo a committed write
            }
        }
        return result as T
    }
    finally {
        await session.endSession()
    }
}

/**
 * Registers a write started without an await so the transaction waits for it before committing.
 * Outside a transaction the write simply runs on its own.
 */
export const track = <T>(write: Promise<T>): Promise<T> => {
    const context = activeContext()
    if (context) {
        context.pending.push(write)
        // The commit sees the failure; until then it must not count as unhandled
        write.catch(() => undefined)
    }
    return write
}

/** Runs `callback` once the caller's transaction commits, or now when there is none. */
export const afterCommit = (callback: () => void) => {
    const context = activeContext()
    if (context) {
        context.afterCommit.push(callback)
    }
    else {
        callback()
    }
}

/**
 * Wraps the named functions of a model so each call is a transaction (or joins the caller's).
 * Used by the model index files, so every external entry point of a write is atomic.
 *
 * Lazy on purpose: the models import each other in a cycle, so a model namespace may not be
 * evaluated yet when its index runs. Reflect.ownKeys lists the exports without reading them, and
 * each one is read on first use.
 */
export const transactional = <T extends object>(model: T, names: readonly (keyof T & string)[]): T => {
    const wrapped = {}
    const transactionalNames = new Set<string | symbol>(names)
    for (const key of Reflect.ownKeys(model)) {
        if (typeof key === 'symbol') {
            continue
        }
        const value = transactionalNames.has(key)
            ? (...args: unknown[]) => withTransaction(async() => Reflect.apply(Reflect.get(model, key) as (...a: unknown[]) => unknown, model, args))
            : undefined
        Object.defineProperty(wrapped, key, {
            enumerable: true,
            get: () => value ?? Reflect.get(model, key),
        })
    }
    for (const name of names) {
        if (!Object.prototype.hasOwnProperty.call(wrapped, name)) {
            throw new Error(`${name} is not exported by the model`)
        }
    }
    return wrapped as T
}
