import * as fake from '../../util/fakegroup.js'
import logger from '../../util/logger.js'
import type { CommandArguments } from '../types.js'
export const command = 'generate-fake-group'
export const builder = function(yargs: import("yargs").Argv) {
    return yargs
        .option('n', {
            alias: 'number',
            describe: 'How many groups to create.',
            type: 'number',
            default: 1
        })
}
export const handler = async function(argv: CommandArguments<typeof builder>): globalThis.Promise<void> {
    let log = logger.createLogger('cli:generate-fake-group')
    let n = argv.n
    async function next(): globalThis.Promise<unknown> {
        return fake.generate().then(function(email) {
            log.info('Created fake group "%s"', email)
            return --n ? next() : null
        })
    }
     await (next()
        .then(function() {
            process.exit(0)
        })
        .catch(function(err) {
            log.fatal('Fake group creation had an error:', err.stack)
            process.exit(1)
        })); return
}
