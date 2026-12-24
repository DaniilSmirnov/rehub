import type {Argv} from 'yargs'
import mock from '../../units/auth/mock.js'
import logger from '../../util/logger.js'
import {checkMockAuth} from '../../units/auth/mock-guard.js'
import type { CommandArguments } from '../types.js'
export const command = 'auth-mock'
export const describe = 'Start a mock auth unit that accepts any user.'
export const builder = (yargs: Argv) => {
    return yargs
        .env('DH')
        .option('app-url', {
            alias: 'a',
            describe: 'URL to the app unit.',
            type: 'string',
            demandOption: true
        })
        .option('basic-auth-password', {
            describe: 'Basic auth password (if enabled).',
            type: 'string',
            default: process.env.BASIC_AUTH_PASSWORD
        })
        .option('basic-auth-username', {
            describe: 'Basic auth username (if enabled).',
            type: 'string',
            default: process.env.BASIC_AUTH_USERNAME
        })
        .option('port', {
            alias: 'p',
            describe: 'The port to bind to.',
            type: 'number',
            default: Number(process.env.PORT || 7120)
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
        .option('use-basic-auth', {
            describe: 'Whether to "secure" the login page with basic authentication.',
            type: 'boolean'
        })
        .option('support', {
            alias: 'sl',
            describe: 'url which needed to access support',
            type: 'string',
            default: 'example.com'
        })
        .option('docsUrl', {
            alias: 'du',
            describe: 'url which needed to access docs',
            type: 'string',
            default: 'example.com'
        })
        .epilog('Each option can be be overwritten with an environment variable ' +
        'by converting the option to uppercase, replacing dashes with ' +
        'underscores and prefixing it with `DH_` (e.g. ' +
        '`DH_SECRET`). With NODE_ENV=production the unit refuses to start ' +
        'without --use-basic-auth. Legacy environment variables like ' +
        'BASIC_AUTH_USERNAME are still accepted, too, but consider them ' +
        'deprecated.')
}
export const handler = async(argv: CommandArguments<typeof builder>): Promise<void> => {
    const log = logger.createLogger('cli:auth-mock')
    const guard = checkMockAuth({
        useBasicAuth: argv.useBasicAuth,
        basicAuthUsername: argv.basicAuthUsername,
        basicAuthPassword: argv.basicAuthPassword,
        nodeEnv: process.env.NODE_ENV
    })
    if (guard.error) {
        log.fatal(guard.error)
        process.exit(1)
    }
    if (guard.warning) {
        log.warn(guard.warning)
    }

    await mock({
        port: argv.port,
        secret: argv.secret,
        ssid: argv.ssid,
        appUrl: argv.appUrl,
        supportUrl: argv.support,
        docsUrl: argv.docsUrl,
        mock: {
            useBasicAuth: argv.useBasicAuth,
            basicAuth: {
                username: argv.basicAuthUsername,
                password: argv.basicAuthPassword
            }
        }
    })
}
