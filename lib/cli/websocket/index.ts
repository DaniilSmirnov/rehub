import websocket from '../../units/websocket/index.js'
import type { CommandArguments } from '../types.js'
export const command = 'websocket'
export const describe = 'Start a websocket unit.'
export const builder = function(yargs: import("yargs").Argv) {
    return yargs
        .env('DH')
        .option('connect-proxy', {type: 'string',
            alias: 'c',
            describe: 'Proxy ROUTER endpoint(s) to connect to.',
            array: true,
            demandOption: true
        })
        .option('port', {
            alias: 'p',
            describe: 'The port to bind to.',
            type: 'number',
            default: Number(process.env.PORT || 7110)
        })
        .option('secret', {
            alias: 's',
            describe: 'The secret to use for auth JSON Web Tokens. Anyone who ' +
            'knows this token can freely enter the system if they want, so keep ' +
            'it safe.',
            type: 'string',
            default: process.env.SECRET,
            demandOption: true
        })
        .option('ssid', {
            alias: 'i',
            describe: 'The name of the session ID cookie.',
            type: 'string',
            default: process.env.SSID || 'ssid'
        })
        .option('storage-url', {
            alias: 'r',
            describe: 'URL to the storage unit.',
            type: 'string',
            demandOption: true
        })
        .epilog('Each option can be be overwritten with an environment variable ' +
        'by converting the option to uppercase, replacing dashes with ' +
        'underscores and prefixing it with `STF_WEBSOCKET_` (e.g. ' +
        '`STF_WEBSOCKET_STORAGE_URL`).')
}
export const handler = async function(argv: CommandArguments<typeof builder>): globalThis.Promise<void> {
     await (websocket({
        port: argv.port,
        secret: argv.secret,
        ssid: argv.ssid,
        storageUrl: argv.storageUrl,
        endpoints: {
            proxy: argv.connectProxy
        }
    })); return
}
