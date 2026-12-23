import os from 'os'
import processor from '../../units/processor/index.js'
import type { CommandArguments } from '../types.js'
export const command = 'processor [name]'
export const describe = 'Start a processor unit.'
export const builder = function(yargs: import("yargs").Argv) {
    return yargs
        .env('DH')
        .strict()
        .option('connect-proxy', {type: 'string',
            alias: 'p',
            describe: 'Proxy ZeroMQ DEALER endpoint to connect to.',
            array: true,
            demandOption: true
        })
        .option('bind-router', {
            alias: 'r',
            describe: 'The address to bind the device-facing ZeroMQ ROUTER endpoint to.',
            type: 'string',
            default: 'tcp://*:7160'
        })
        .option('name', {
            describe: 'An easily identifiable name for log output and the DEALER routing id.',
            type: 'string',
            default: os.hostname()
        })
        .option('heartbeat-timeout', {
            describe: 'How long to wait for a heartbeat (in milliseconds) until marking a device absent.',
            type: 'number',
            default: 30000
        })
        .option('public-ip', {
            alias: 'pi',
            describe: 'Defined public ip for stf',
            type: 'string',
            default: 'localhost'
        })
        .option('auto-restore-owner', {
            describe: 'Keep a device for the same user whenever it disappears while in use ' +
            '(for example, to reboot), and hand it back when it returns within two minutes. ' +
            'Off by default: a device that disappears is released. Set it the same way on ' +
            'every processor.',
            type: 'boolean',
            default: false
        })
        .epilog('Each option can be be overwritten with an environment variable ' +
        'by converting the option to uppercase, replacing dashes with ' +
        'underscores and prefixing it with `DH_PROCESSOR_` (e.g. ' +
        '`DH_PROCESSOR_CONNECT_PROXY`).')
}
export const handler = async function(argv: CommandArguments<typeof builder>): globalThis.Promise<void> {
     await (processor({
        name: argv.name,
        endpoints: {
            proxy: argv.connectProxy,
            deviceRouter: argv.bindRouter,
        },
        heartbeatTimeout: argv.heartbeatTimeout,
        publicIp: argv.publicIp,
        autoRestoreOwner: argv.autoRestoreOwner
    })); return
}
