import Promise from 'bluebird'
import r from 'rethinkdb'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import srv from '../../util/srv.js'

const log = logger.createLogger('rdb')

async function openConnection(): globalThis.Promise<r.Connection> {
    const records = await srv.resolve(process.env.RETHINKDB_PORT_28015_TCP || 'tcp://127.0.0.1:28015')
    for (const record of records) {
        log.info('Connecting to %s:%d', record.name, record.port)
        try {
            const options: r.ConnectionOptions & {authKey: string} = {
                host: record.name,
                port: Number(record.port),
                db: process.env.RETHINKDB_ENV_DATABASE || 'stf',
                authKey: process.env.RETHINKDB_ENV_AUTHKEY || ''
            }
            return await r.connect(options)
        }
        catch (error) {
            if (!(error instanceof Error) || !['ReqlDriverError', 'RqlDriverError'].includes(error.name)) {
                throw error
            }
            log.info('Unable to connect to %s:%d', record.name, record.port)
        }
    }
    throw new Error('No hosts left to try')
}

function connect(): Promise<r.Connection> {
    let connection: r.Connection | null = null
    const queue: ((connection: r.Connection) => void)[] = []
    let goingDown = false
    lifecycle.observe(() => {
        goingDown = true
        return connection?.close()
    })
    function createConnection(): void {
        void openConnection().then(conn => {
            connection = conn
            conn.on('close', () => {
                if (connection !== conn) {
                    return
                }
                log.warn('Connection closed')
                connection = null
                if (!goingDown) {
                    createConnection()
                }
            })
            queue.splice(0).forEach(resolve => resolve(conn))
        }).catch((error: unknown) => {
            log.fatal(error instanceof Error ? error.message : String(error))
            lifecycle.fatal()
        })
    }
    createConnection()
    return new Promise(resolve => {
        if (connection) {
            resolve(connection)
        }
        else {
            queue.push(resolve)
        }
    })
}

function ensureConnectivity<Args extends unknown[], Result>(fn: (...args: Args) => Result) {
    return (...args: Args) => connect().then(() => fn(...args))
}

function close() {
    return connect().then(connection => connection.close())
}

function run<Result>(query: r.Operation<Result>, options?: r.OperationOptions): Promise<Result> {
    return connect().then(connection => options ? query.run(connection, options) : query.run(connection))
}

export default {connect, ensureConnectivity, close, run}
