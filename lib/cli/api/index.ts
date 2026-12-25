import type {Argv} from 'yargs'
import api from '../../units/api/index.js'
import type { CommandArguments } from '../types.js'

export const command = 'api'
export const describe = 'Start an API unit.'

export const builder = (yargs: Argv) => yargs
    .env('DH')
    .option('connect-proxy', {
        alias: 'c',
        describe: 'Proxy ROUTER endpoint(s) to connect to.',
        type: 'string',
        array: true,
        demand: true
    })
    .option('port', {
        alias: 'p',
        describe: 'The port to bind to.',
        type: 'number',
        default: Number(process.env.PORT) || 7106
    })
    .option('secret', {
        alias: 's',
        describe: 'The secret to use for auth JSON Web Tokens. Anyone who ' +
        'knows this token can freely enter the system if they want, so keep ' +
        'it safe.',
        type: 'string',
        default: process.env.SECRET,
        demand: true
    })
    .option('ssid', {
        alias: 'i',
        describe: 'The name of the session ID cookie.',
        type: 'string',
        default: process.env.SSID || 'ssid'
    })
    .option('storage-url', {
        alias: 'r',
        describe: 'The URL to the storage unit.',
        type: 'string'
    })
    .option('allow-fake-devices', {
        describe: 'Enable GET /api/v1/devices/fake, which creates fake devices in the database. ' +
        'For test environments only.',
        type: 'boolean',
        default: false
    })
    .epilog('Each option can be be overwritten with an environment variable ' +
    'by converting the option to uppercase, replacing dashes with ' +
    'underscores and prefixing it with `DH_` (e.g. ' +
    '`DH_PORT`).')

export const handler = (argv: CommandArguments<typeof builder>) => api({
    port: argv.port,
    ssid: argv.ssid,
    secret: argv.secret,
    storageUrl: argv.storageUrl,
    allowFakeDevices: argv.allowFakeDevices,
    endpoints: {
        proxy: argv.connectProxy
    }
})
