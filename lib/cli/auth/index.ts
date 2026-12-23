import type {Argv} from 'yargs'
import * as ldapCli from '../auth-ldap/index.js'
import * as mockCli from '../auth-mock/index.js'
import * as oauth2Cli from '../auth-oauth2/index.js'
import * as openidCli from '../auth-openid/index.js'
import * as saml2Cli from '../auth-saml2/index.js'
import {ldapStrategy} from '../../units/auth/ldap.js'
import {mockStrategy} from '../../units/auth/mock.js'
import {oauth2Strategy} from '../../units/auth/oauth2/index.js'
import {openidStrategy} from '../../units/auth/openid.js'
import {saml2Strategy} from '../../units/auth/saml2.js'
import {startAuthServer, type AuthStrategy} from '../../units/auth/common.js'
import {checkMockAuth} from '../../units/auth/mock-guard.js'
import logger from '../../util/logger.js'

// One auth unit with one or several login methods, e.g. --strategy ldap,oauth2. Each method
// takes the options of its own auth-<method> command; those commands still work as before.

const mockOptions = (argv: any) => ({
    appUrl: argv.appUrl,
    secret: argv.secret,
    mock: {
        useBasicAuth: argv.useBasicAuth,
        basicAuth: {
            username: argv.basicAuthUsername,
            password: argv.basicAuthPassword
        }
    }
})

interface StrategyCli {
    builder: (yargs: Argv) => Argv
    options: (argv: any) => any
    create: (options: any) => AuthStrategy
}

export const STRATEGIES: Record<string, StrategyCli> = {
    ldap: {builder: ldapCli.builder as any, options: ldapCli.options, create: ldapStrategy},
    mock: {builder: mockCli.builder as any, options: mockOptions, create: mockStrategy},
    oauth2: {builder: oauth2Cli.builder as any, options: oauth2Cli.options, create: oauth2Strategy},
    openid: {builder: openidCli.builder as any, options: openidCli.options, create: openidStrategy},
    saml2: {builder: saml2Cli.builder as any, options: saml2Cli.options, create: saml2Strategy},
}

// Options every method shares; the unit sets them once
const SHARED = new Set(['app-url', 'port', 'secret', 'ssid', 'support', 'docsUrl'])

/**
 * Adds a method's options to yargs, none of them required, and returns the ones its own
 * command requires: they are checked only when the method is chosen.
 */
export function addStrategyOptions(yargs: Argv, cli: StrategyCli): string[] {
    const required: string[] = []
    const proxy: any = new Proxy(yargs, {
        get(target: any, prop) {
            if (prop === 'option' || prop === 'options') {
                return (key: string, opts: any = {}) => {
                    if (opts.demand || opts.demandOption) {
                        required.push(key)
                    }
                    if (!SHARED.has(key)) {
                        target.option(key, {...opts, demand: false, demandOption: false})
                    }
                    return proxy
                }
            }
            if (prop === 'env' || prop === 'epilog' || prop === 'epilogue') {
                return () => proxy
            }
            const value = target[prop]
            return typeof value === 'function' ? (...args: any[]) => {
                const result = value.apply(target, args)
                return result === target ? proxy : result
            } : value
        },
    })
    cli.builder(proxy)
    return required.filter(key => !SHARED.has(key))
}

const camel = (key: string) => key.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())

export const command = 'auth'
export const describe = 'Start an auth unit with one or more login methods.'
const required: Record<string, string[]> = {}
export const builder = function(yargs: Argv) {
    yargs
        .env('DH')
        .option('strategy', {
            describe: `Login methods, comma-separated or repeated: ${Object.keys(STRATEGIES).join(', ')}. ` +
                'With several, /auth/ shows a page to pick one; point the app\'s --auth-url at it.',
            type: 'array',
            string: true,
            demandOption: true,
            coerce: (values: string[]) => values.flatMap(v => String(v).split(',')).map(v => v.trim()).filter(Boolean),
        })
        .option('app-url', {
            alias: 'a',
            describe: 'URL to the app unit.',
            type: 'string',
            demandOption: true
        })
        .option('port', {
            alias: 'p',
            describe: 'The port to bind to.',
            type: 'number',
            default: Number(process.env.PORT) || 7120
        })
        .option('secret', {
            alias: 's',
            describe: 'The secret to use for auth JSON Web Tokens. Anyone who knows this token can ' +
                'freely enter the system if they want, so keep it safe.',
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
        .option('support', {
            describe: 'URL users can go to for support.',
            type: 'string',
            default: 'example.com'
        })
        .option('docsUrl', {
            describe: 'URL of the documentation.',
            type: 'string',
            default: 'example.com'
        })
    for (const [name, cli] of Object.entries(STRATEGIES)) {
        required[name] = addStrategyOptions(yargs, cli)
    }
    return yargs
        .check((argv: any) => {
            for (const name of argv.strategy as string[]) {
                if (!STRATEGIES[name]) {
                    throw new Error(`Unknown login method "${name}"; use ${Object.keys(STRATEGIES).join(', ')}`)
                }
                const missing = required[name].filter(key => argv[camel(key)] === undefined || argv[camel(key)] === '')
                if (missing.length) {
                    throw new Error(`--strategy ${name} needs ${missing.map(key => `--${key}`).join(', ')}`)
                }
            }
            return true
        })
        .epilog('Each option can be overwritten with an environment variable by converting the option ' +
            'to uppercase, replacing dashes with underscores and prefixing it with `DH_` (e.g. `DH_STRATEGY`).')
}

export const handler = function(argv: any) {
    const names = [...new Set(argv.strategy as string[])]
    if (names.includes('mock')) {
        const log = logger.createLogger('cli:auth')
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
    }
    return startAuthServer({
        port: argv.port,
        supportUrl: argv.support,
        docsUrl: argv.docsUrl,
        unitName: names.length === 1 ? `auth-${names[0]}` : 'auth',
        strategies: names.map(name => STRATEGIES[name].create(STRATEGIES[name].options(argv))),
    })
}
