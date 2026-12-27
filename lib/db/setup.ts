import { Db,MongoServerError } from 'mongodb';
import logger from '../util/logger.js';
import tables from './tables.ts';

interface TableOptions {
    primaryKey: string;
}

export default async function setupDb(conn: Db): Promise<Db> {
    const log = logger.createLogger('db:setup')

    async function createTable(
        table: string,
        options: TableOptions
    ): Promise<void> {
        const index: Record<string, 1> = {[options.primaryKey]: 1}

        try {
            await conn.createCollection(table, {
                changeStreamPreAndPostImages: {enabled: true},
            })

            log.info('Table "%s" created', table)
        }
        catch (err) {
            if(err instanceof MongoServerError) {
                if(err.message.includes('already exists')) {
                    log.info('Table "%s" already exists', table)
                }
                else if (err.message.includes('No master available')) {
                    await new Promise((resolve) => setTimeout(resolve, 1000))
                    return createTable(table, options) // retry
                }
                else {
                    throw err
                }
            }
            else {
                throw err
            }
        }
        // Also for a table that already exists: createIndex is a no-op when the index is there,
        // and a table created by an older version may lack it
        try {
            await conn.collection(table).createIndex(index, {unique: true})
        }
        catch (err) {
            // Duplicates left by an older version: keep the table usable, say what to clean up
            if (err instanceof MongoServerError && err.code === 11000) {
                log.warn('Table "%s" has duplicate "%s" values, unique index not created: %s',
                    table, options.primaryKey, err.message)
                return
            }
            throw err
        }
    }

    // The lookups every unit makes on its hot paths. Without these each one scans the whole
    // collection, which is what a large fleet under load notices first.
    const secondaryIndexes: Record<string, Record<string, 1 | -1>[]> = {
        devices: [
            {'group.id': 1},
            {'group.origin': 1},
            {'owner.email': 1},
            {present: 1, presenceChangedAt: 1},
            {'provider.name': 1},
        ],
        users: [
            {'adbKeys.fingerprint': 1},
            {privilege: 1},
            {'groups.subscribed': 1},
        ],
        groups: [
            {users: 1},
            {'owner.email': 1},
            {privilege: 1},
        ],
        accessTokens: [
            {email: 1, title: 1},
        ],
        teams: [
            {users: 1},
            {groups: 1},
        ],
    }

    // Create all tables in parallel
    await Promise.all(
        Object.entries(tables).map(([table, options]) =>
            createTable(table, options)
        )
    )

    await Promise.all(Object.entries(secondaryIndexes).flatMap(([table, indexes]) =>
        indexes.map(index => conn.collection(table).createIndex(index))
    ))
    log.info('Indexes are in place')

    return conn
}
