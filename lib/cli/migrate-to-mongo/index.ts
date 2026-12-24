import type { Document } from 'mongodb'
import r from 'rethinkdb'
import db from '../../db/index.js'
import logger from '../../util/logger.js'
import rdb from './rdb.js'
export const command = 'migrate-to-mongo'
export const describe = 'Migrates the database to mongoDB.'
export const builder = function(yargs: import("yargs").Argv) {
    return yargs
}
export const handler = async function(): globalThis.Promise<void> {
    const log = logger.createLogger('cli:migrate-to-mongo')
    log.info('Starting migrate to mongodb')
    const tables = ['users', 'groups', 'logs', 'stats', 'accessTokens', 'devices', 'vncauth']
    function performMigrate() {
        return db.connect().then(client => {
            return Promise.all(tables.map((table) => {
                return rdb.run(r.table(table)).then((cursor ) => {
                    return cursor.toArray<Document>()
                        .then((tableData ) => {
                            return client.collection(table).insertMany(tableData).then(stats => {
                                log.info('Migration result for ' + table + ' inserted ' + stats.insertedCount)
                            })
                        })
                        .catch((e ) => {
                            log.error('Error while migrating ' + table + ' ' + e)
                        })
                })
            }))
                .then(() => {
                    log.info('Migration ended')
                    process.exit(0)
                })
        })
    }
    await performMigrate()
}
