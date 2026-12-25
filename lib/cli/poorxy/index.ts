import poorxy from '../../units/poorxy/index.js'
import type { CommandArguments } from '../types.js'
export const command = 'poorxy'
export const builder = function(yargs: import("yargs").Argv) {
    return yargs
        .env('DH')
        .option('api-url', {
            alias: 'i',
            describe: 'URL to the api unit.',
            type: 'string',
            demandOption: true
        })
        .option('app-url', {
            alias: 'u',
            describe: 'URL to the app unit.',
            type: 'string',
            demandOption: true
        })
        .option('auth-url', {
            alias: 'a',
            describe: 'URL to the auth unit.',
            type: 'string',
            demandOption: true
        })
        .option('port', {
            alias: 'p',
            describe: 'The port to launch poorxy on.',
            type: 'number',
            default: Number(process.env.PORT || 7100)
        })
        .option('storage-plugin-apk-url', {
            describe: 'URL to the APK storage plugin unit.',
            type: 'string',
            demandOption: true
        })
        .option('storage-plugin-image-url', {
            describe: 'URL to the image storage plugin unit.',
            type: 'string',
            demandOption: true
        })
        .option('storage-url', {
            alias: 'r',
            describe: 'URL to the storage unit.',
            type: 'string',
            demandOption: true
        })
        .option('websocket-url', {
            alias: 'w',
            describe: 'URL to the websocket unit.',
            type: 'string',
            demandOption: true
        })
        .epilog('Each option can be be overwritten with an environment variable ' +
        'by converting the option to uppercase, replacing dashes with ' +
        'underscores and prefixing it with `STF_POORXY_` (e.g. ' +
        '`STF_POORXY_PORT`).')
}
export const handler = async function(argv: CommandArguments<typeof builder>): globalThis.Promise<void> {
     await (poorxy({
        port: argv.port,
        appUrl: argv.appUrl,
        apiUrl: argv.apiUrl,
        authUrl: argv.authUrl,
        websocketUrl: argv.websocketUrl,
        storageUrl: argv.storageUrl,
        storagePluginImageUrl: argv.storagePluginImageUrl,
        storagePluginApkUrl: argv.storagePluginApkUrl
    })); return
}
