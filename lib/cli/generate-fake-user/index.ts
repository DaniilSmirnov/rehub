import * as fake from '../../util/fakeuser.js'
import logger from '../../util/logger.js'
import type { CommandArguments } from '../types.js'
export const command = 'generate-fake-user'
export const builder = function(yargs: import("yargs").Argv) {
    return yargs
        .option('n', {
            alias: 'number',
            describe: 'How many users to create.',
            type: 'number',
            default: 1
        })
}
export const handler = async function(argv: CommandArguments<typeof builder>): globalThis.Promise<void> {
    let log = logger.createLogger('cli:generate-fake-user')
    let n = argv.n
    async function next(): globalThis.Promise<unknown> {
        return fake.generate().then(function(email) {
            log.info('Created fake user "%s"', email)
            return --n ? next() : null
        })
    }
     await (next()
        .then(function() {
            process.exit(0)
        })
        .catch(function(err) {
            log.fatal('Fake user creation had an error:', err.stack)
            process.exit(1)
        })); return
}
