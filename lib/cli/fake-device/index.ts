import fakeDevice from '../../units/fake-device/index.js'
import type {CommandArguments} from '../types.js'

export const command = 'fake-device'

export const describe = 'Start a device that answers device commands without any hardware (test stacks only).'

export function builder(yargs: import('yargs').Argv) {
    return yargs
        .option('connect-processor', {
            alias: 'p',
            describe: 'Processor ROUTER endpoint to connect to.',
            array: true,
            type: 'string',
            demandOption: true
        })
        .option('serial', {
            describe: 'The serial of the device.',
            type: 'string',
            demandOption: true
        })
        .option('provider', {
            alias: 'n',
            describe: 'The name of the provider the device claims.',
            type: 'string',
            default: 'fake-provider'
        })
        .option('model', {
            describe: 'The model the device reports.',
            type: 'string',
            default: 'fake-live-device'
        })
        .option('public-ip', {
            describe: 'The address its remote connect URL names.',
            type: 'string',
            default: '127.0.0.1'
        })
        .option('connect-port', {
            describe: 'The port its remote connect URL names; nothing listens there.',
            type: 'number',
            default: 7399
        })
        .option('group-timeout', {
            alias: 't',
            describe: 'Timeout in seconds for automatic release of inactive devices.',
            type: 'number',
            default: 900
        })
        .option('heartbeat-interval', {
            describe: 'Send interval in milliseconds for heartbeat messages.',
            type: 'number',
            default: 10000
        })
        .option('provider-control', {
            describe: 'Also answer connection diagnostics as the provider of the device.',
            type: 'boolean',
            default: false
        })
        .option('silent', {
            describe: 'Be a silent device.',
            type: 'boolean',
            default: false
        })
        .option('silent-allowed-email', {
            describe: 'Users who may see the silent device.',
            type: 'string',
            array: true,
            default: [] as string[]
        })
}

export function handler(argv: CommandArguments<typeof builder>) {
    return fakeDevice({
        serial: argv.serial,
        provider: argv.provider,
        model: argv.model,
        publicIp: argv.publicIp,
        connectPort: argv.connectPort,
        endpoints: {processor: argv.connectProcessor},
        groupTimeout: argv.groupTimeout * 1000,
        heartbeatInterval: argv.heartbeatInterval,
        providerControl: argv.providerControl,
        silent: argv.silent,
        silentAllowedEmail: argv.silentAllowedEmail,
    })
}

export default {
    command,
    builder,
    handler
}
