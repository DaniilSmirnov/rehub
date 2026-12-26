import mongo from 'mongodb'
import logger from '../util/logger.js'
import srv from '../util/srv.js'
import type { Collections } from './documents.js'
import _setup from './setup.js'
import { bindClient, currentSession } from './transaction.js'

const log = logger.createLogger('db')

const options = {
    // These environment variables are exposed when we --link to a
    // MongoDB container.
    url: process.env.MONGODB_PORT_27017_TCP || 'mongodb://127.0.0.1:27017',
    db: process.env.MONGODB_DB_NAME || 'stf',
    authKey: process.env.MONGODB_ENV_AUTHKEY,
    adbPortsRange: process.env.adbPortsRange || '29000-29999',
}

// Where each collection method takes its options, so the session of a running transaction can be
// added (see transaction.ts). Methods not listed (watch, indexes, ...) never join a transaction.
const optionsIndex: Record<string, number> = {
    find: 1, findOne: 1, aggregate: 1, countDocuments: 1, distinct: 2,
    insertOne: 1, insertMany: 1, bulkWrite: 1,
    updateOne: 2, updateMany: 2, replaceOne: 2,
    deleteOne: 1, deleteMany: 1,
    findOneAndUpdate: 2, findOneAndReplace: 2, findOneAndDelete: 1,
}

const withTransactionSession = <T extends object>(collection: T): T => new Proxy(collection, {
    get(target, prop) {
        const value: unknown = Reflect.get(target, prop, target)
        if (typeof value !== 'function') {
            return value
        }
        const index = typeof prop === 'string' ? optionsIndex[prop] : undefined
        if (index === undefined) {
            return value.bind(target)
        }
        return (...args: unknown[]) => {
            const session = currentSession()
            if (session) {
                for (let i = 0; i < index; i++) {
                    args[i] ??= prop === 'aggregate' ? [] : {}
                }
                args[index] = {...args[index] as object, session}
            }
            return Reflect.apply(value, target, args)
        }
    }
})

export default class DbClient {
    static connection: mongo.Db
    // One wrapped collection per connection and name (tests swap the connection)
    private static collections = new WeakMap<mongo.Db, Map<string, unknown>>()
    private static connecting?: Promise<mongo.Db>

    /**
     * Connects once; later calls return the same connection.
     *
     * Change broadcasts and device Ungroup requests are not sent from here any more: writes
     * queue them in the outbox in the same transaction (db/outbox.ts), and the api unit relays
     * them (startOutboxRelay). Group schedules live in the groupTasks collection.
     *
     * Note: No longer needed to get collection.
     * Use `DbClient.collection('name')`
     * Or  `DbClient.groups`
     */
    static async connect(): Promise<mongo.Db> {
        if (DbClient.connection) {
            return DbClient.connection
        }
        DbClient.connecting ??= (async() => {
            const records = await srv.resolve(options.url)
            if (!records.shift()) {
                throw new Error('No hosts left to try')
            }

            const client = new mongo.MongoClient(options.url, {
                monitorCommands: false,
            })
            const conn = await client.connect()
            return (DbClient.connection = conn.db(options.db))
        })().finally(() => {
            DbClient.connecting = undefined
        })
        return DbClient.connecting
    }

    static collection = <K extends keyof Collections>(name: K): mongo.Collection<Collections[K]> => {
        const connection = DbClient.connection
        let byName = DbClient.collections.get(connection)
        if (!byName) {
            byName = new Map()
            DbClient.collections.set(connection, byName)
        }
        let collection = byName.get(name) as mongo.Collection<Collections[K]> | undefined
        if (!collection) {
            collection = withTransactionSession(connection.collection<Collections[K]>(name))
            byName.set(name, collection)
        }
        return collection
    }

    static get groups() {
        return DbClient.collection('groups')
    }

    static get users() {
        return DbClient.collection('users')
    }

    static get devices() {
        return DbClient.collection('devices')
    }

    static get teams() {
        return DbClient.collection('teams')
    }

    // Verifies that we can form a connection. Useful if it's necessary to make
    // sure that a handler doesn't run at all if the database is on a break. In
    // normal operation connections are formed lazily. In particular, this was
    // an issue with the processor unit, as it started processing messages before
    // it was actually truly able to save anything to the database. This lead to
    // lost messages in certain situations.
    static ensureConnectivity = <Args extends unknown[], Result>(fn: (...args: Args) => Result) =>
        async(...args: Args): Promise<Awaited<Result>> => {
            await DbClient.connect();
            log.info("Db is up");
            return await fn(...args);
        }

    // Sets up the database
    static setup = () => DbClient.connect().then((conn) => _setup(conn))
    static getRange = () => '20000-29999'
}

// A Db keeps its client, though the driver's types do not say so
bindClient(async() => (await DbClient.connect() as mongo.Db & {client: mongo.MongoClient}).client)
