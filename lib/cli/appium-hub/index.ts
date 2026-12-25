import type {Argv} from 'yargs'
import appiumHub from '../../units/appium-hub/index.js'
import type {CommandArguments} from '../types.js'

export const command = 'appium-hub'
export const describe = 'Start a WebDriver endpoint that runs Appium sessions on rehub devices.'
export const builder = function(yargs: Argv) {
    return yargs
        .env('DH')
        .option('port', {
            alias: 'p',
            describe: 'The port to bind to.',
            type: 'number',
            default: Number(process.env.PORT) || 4723,
        })
        .option('api-url', {
            describe: 'The rehub REST API, e.g. https://rehub.example.com/api/v1.',
            type: 'string',
            demandOption: true,
        })
        .option('appium-url', {
            describe: 'The Appium server that runs the sessions.',
            type: 'string',
            default: 'http://127.0.0.1:4724',
        })
        .option('adb-host', {
            describe: 'The ADB server that Appium uses; the hub connects the devices to it.',
            type: 'string',
            default: '127.0.0.1',
        })
        .option('adb-port', {
            describe: 'The port of that ADB server.',
            type: 'number',
            default: 5037,
        })
        .option('system-port-start', {
            describe: 'The first port handed out to UiAutomator2 sessions as appium:systemPort.',
            type: 'number',
            default: 8200,
        })
        .option('system-port-count', {
            describe: 'How many such ports, which is also how many sessions run at once.',
            type: 'number',
            default: 100,
        })
        .option('create-timeout', {
            describe: 'How long Appium may take to start a session, in seconds.',
            type: 'number',
            default: 600,
        })
        .epilog('Each option can be overwritten with an environment variable by converting ' +
            'the option to uppercase, replacing dashes with underscores and prefixing it with ' +
            '`DH_` (e.g. `DH_API_URL`).')
}
export const handler = function(argv: CommandArguments<typeof builder>) {
    return appiumHub({
        port: argv.port,
        apiUrl: argv.apiUrl,
        appiumUrl: argv.appiumUrl,
        adbHost: argv.adbHost,
        adbPort: argv.adbPort,
        systemPortStart: argv.systemPortStart,
        systemPortCount: argv.systemPortCount,
        createTimeout: argv.createTimeout * 1000,
    })
}
