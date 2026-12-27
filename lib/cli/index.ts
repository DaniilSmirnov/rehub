/**
* Copyright 2019 contains code contributed by Orange SA, authors: Denis Barbaron - Licensed under the Apache license 2.0
**/

import yargs,{ type CommandModule } from 'yargs'
import { hideBin } from 'yargs/helpers'
import globalLogger from '../util/logger.js'
import {checkSecret} from './secret-guard.js'
import * as api from './api/index.js'
import * as app from './app/index.js'
import * as auth from './auth/index.js'
import * as appiumHub from './appium-hub/index.js'
import * as authLdap from './auth-ldap/index.js'
import * as authMock from './auth-mock/index.js'
import * as authOauth2 from './auth-oauth2/index.js'
import * as authOpenid from './auth-openid/index.js'
import * as authSaml2 from './auth-saml2/index.js'
import * as device from './device/index.js'
import * as doctor from './doctor/index.js'
import * as fakeDevice from './fake-device/index.js'
import * as generateFakeDevice from './generate-fake-device/index.js'
import * as generateFakeGroup from './generate-fake-group/index.js'
import * as generateFakeUser from './generate-fake-user/index.js'
import * as generateServiceUser from './generate-service-user/index.js'
import * as groupsEngine from './groups-engine/index.js'
import * as iosDevice from './ios-device/index.js'
import * as iosProvider from './ios-provider/index.js'
import * as local from './local/index.js'
import * as migrateToMongo from './migrate-to-mongo/index.js'
import * as migrate from './migrate/index.js'
import * as poorxy from './poorxy/index.js'
import * as processor from './processor/index.js'
import * as provider from './provider/index.js'
import * as proxy from './proxy/index.js'
import * as storagePluginApk from './storage-plugin-apk/index.js'
import * as storagePluginImage from './storage-plugin-image/index.js'
import * as storageS3 from './storage-s3/index.js'
import * as storageTemp from './storage-temp/index.js'
import * as tizenDevice from './tizen-device/index.js'
import * as vncDevice from './vnc-device/index.js'
import * as websocket from './websocket/index.js'

const cli = yargs(hideBin(process.argv)).usage('Usage: $0 <command> [options]')
    .strict()
    .fail((msg, err) => {
        if (!msg || !msg?.includes('Unknown argument')) {
            throw err || new Error(msg)
        }

        const foundKeys = msg.replace(/Unknown argument(s)?: /, '').split(', ')

        const realBadCliArgs = foundKeys.filter((key ) =>
            process.argv.slice(2).some(arg =>
                arg === `--${key}` ||
                arg.startsWith(`--${key}=`) ||
                arg === `-${key}`
            )
        )

        if (realBadCliArgs.length === 0) {
            return
        }

        const finalMsg = realBadCliArgs.length === 1 ?
            `Unknown argument: ${realBadCliArgs[0]}` :
            `Unknown arguments: ${realBadCliArgs.join(', ')}`

        throw new Error(finalMsg)
    })

function registerCommand<Options>(command: CommandModule<object, Options>): void {
    cli.command(command)
}

registerCommand(api)
registerCommand(app)
registerCommand(auth)
registerCommand(appiumHub)
registerCommand(authLdap)
registerCommand(authMock)
registerCommand(authOauth2)
registerCommand(authOpenid)
registerCommand(authSaml2)
registerCommand(groupsEngine)
registerCommand(device)
registerCommand(iosDevice)
registerCommand(tizenDevice)
registerCommand(vncDevice)
registerCommand(fakeDevice)
registerCommand(doctor)
registerCommand(generateFakeDevice)
registerCommand(generateFakeUser)
registerCommand(generateFakeGroup)
registerCommand(generateServiceUser)
registerCommand(local)
registerCommand(migrate)
registerCommand(migrateToMongo)
registerCommand(poorxy)
registerCommand(processor)
registerCommand(provider)
registerCommand(iosProvider)
registerCommand(storagePluginApk)
registerCommand(storagePluginImage)
registerCommand(storageS3)
registerCommand(storageTemp)
registerCommand(proxy)
registerCommand(websocket)

void cli
    .demandCommand(1, 'Must provide a valid command.')
    .help('h', 'Show help.')
    .alias('h', 'help')
    .version()
    .alias('V', 'version')
    .middleware([(argv) => {
        globalLogger.unit = argv._[0] + ''
        // Each unit takes --secret, stf local --auth-secret
        const check = checkSecret(argv.secret ?? argv.authSecret, process.env.NODE_ENV)
        if (check.error) {
            throw new Error(check.error)
        }
        if (check.warning) {
            globalLogger.createLogger('cli').warn(check.warning)
        }
    }])
    .parseAsync()
    // A unit that fails to start says so and exits, instead of dying of an unhandled rejection
    .catch((err: unknown) => {
        globalLogger.createLogger('cli').fatal('%s', err instanceof Error ? err.stack ?? err.message : String(err))
        process.exit(1)
    })
