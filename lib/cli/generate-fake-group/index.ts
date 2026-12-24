import {errorStack as caughtErrorStack} from '../../util/validation.js'
import type {Argv} from 'yargs'
import logger from '../../util/logger.js'
import * as fake from '../../dev/fakegroup.js'

export const command = 'generate-fake-group'

export const builder = (yargs: Argv) => yargs
    .option('number', {
        alias: 'n',
        describe: 'How many groups to create.',
        type: 'number',
        default: 1
    })

export const handler = async(argv: {number: number}) => {
    const log = logger.createLogger('cli:generate-fake-group')
    try {
        for (let i = 0; i < argv.number; i++) {
            const id = await fake.generate()
            log.info('Created fake group "%s"', id)
        }
        process.exit(0)
    }
    catch (err: unknown) {
        log.fatal('Fake group creation had an error: %s', caughtErrorStack(err))
        process.exit(1)
    }
}
