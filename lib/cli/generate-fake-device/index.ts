import {errorStack as caughtErrorStack} from '../../util/validation.js'
import type {Argv} from 'yargs'
import db from '../../db/index.js'
import logger from '../../util/logger.js'
import * as fake from '../../dev/fakedevice.js'

export const command = 'generate-fake-device <model>'

export const builder = (yargs: Argv) => yargs
    .option('number', {
        alias: 'n',
        describe: 'How many devices to create.',
        type: 'number',
        default: 1
    })
    .positional('model', {
        describe: 'Device model name.',
        type: 'string'
    })

export const handler = async(argv: {number: number, model?: string}) => {
    const log = logger.createLogger('cli:generate-fake-device')
    try {
        await db.connect()
        for (let i = 0; i < argv.number; i++) {
            const id = await fake.generate(argv.model)
            log.info('Created fake device "%s"', id)
        }
        process.exit(0)
    }
    catch (err: unknown) {
        log.fatal('Fake device creation had an error: %s', caughtErrorStack(err))
        process.exit(1)
    }
}
