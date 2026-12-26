import app from '../../units/app/index.js'
import type { CommandArguments } from '../types.js'
export const command = 'app'
export const describe = 'Start an app unit.'
export const builder = function(yargs: import("yargs").Argv) {
    return yargs
        .env('DH')
        .option('auth-url', {
            alias: 'a',
            describe: 'URL to the auth unit.',
            type: 'string',
            demandOption: true
        })
        .option('port', {
            alias: 'p',
            describe: 'The port to bind to.',
            type: 'number',
            default: Number(process.env.PORT || 7105)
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
        .option('user-profile-url', {
            describe: 'URL to an external user profile page.',
            type: 'string'
        })
        .option('websocket-url', {
            alias: 'w',
            describe: 'URL to the websocket unit.',
            type: 'string',
            demandOption: true
        })
        .option('frame-ancestors', {
            describe: 'Origins that may show the app in a frame, e.g. https://portal.example.com. ' +
            'Other sites cannot frame it (clickjacking).',
            type: 'array',
            string: true,
            default: []
        })
        .option('additional-url', {
            alias: 'au',
            describe: 'URL to button near logo',
            type: 'string',
            demandOption: false,
            default: ''
        })
        .epilog('Each option can be be overwritten with an environment variable ' +
        'by converting the option to uppercase, replacing dashes with ' +
        'underscores and prefixing it with `STF_APP_` (e.g. ' +
        '`STF_APP_AUTH_URL`).')
}
export const handler = async function(argv: CommandArguments<typeof builder>): globalThis.Promise<void> {
     await (app({
        port: argv.port,
        secret: argv.secret,
        ssid: argv.ssid,
        authUrl: argv.authUrl,
        websocketUrl: argv.websocketUrl,
        userProfileUrl: argv.userProfileUrl,
        additionalUrl: argv.additionalUrl,
        frameAncestors: argv.frameAncestors
    })); return
}
