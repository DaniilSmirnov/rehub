import db from '../../db/index.js'
import * as fake from '../../util/fakedevice.js'
import logger from '../../util/logger.js'
import type { CommandArguments } from '../types.js'

export const command = 'generate-fake-device <model>'

export const builder = function(yargs: import("yargs").Argv) {
    return yargs
        .positional('model', {type: 'string', demandOption: true})
        .option('number', {
            alias: 'n',
            describe: 'How many devices to create.',
            type: 'number',
            default: 1
        })
}
export const handler = async function(argv: CommandArguments<typeof builder>): globalThis.Promise<void> {
    await db.connect()
    let log = logger.createLogger('cli:generate-fake-device')
    let n = argv.number
    async function next(): globalThis.Promise<unknown> {
        return fake.generate(argv.model).then(function(serial) {
            log.info('Created fake device "%s"', serial)
            return --n ? next() : null
        })
    }
     await (next()
        .then(function() {
            process.exit(0)
        })
        .catch(function(err) {
            log.fatal('Fake device creation had an error:', err.stack)
            process.exit(1)
        })); return
}
