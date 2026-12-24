import {errorMessage as formatCaughtError} from '../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import {Utils} from '@u4/adbkit'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import router from '../../base-device/support/router.js'
import transport from '../../base-device/support/transport.js'
import adb from '../support/adb.js'
import sdk from '../support/sdk.js'
import group from './group.js'
import {DeviceEnvironmentMessage} from '../../../wire/wire.js'
import {
    EnvironmentError,
    looksLikeFailure,
    parseNightMode,
    planEnvironment,
    resetCommands,
    type EnvironmentOriginal,
    type EnvironmentStep,
} from './util/environment-commands.js'

// Changes the emulated environment of the device on request and undoes every change when the
// user releases it, so that the next user gets the device as it was
export default syrup.serial()
    .dependency(adb)
    .dependency(sdk)
    .dependency(router)
    .dependency(transport)
    .dependency(group)
    .define(function(options, adb, sdk, router, transport, group) {
        const log = logger.createLogger('device:plugins:environment')
        const changed = new Set<EnvironmentStep['name']>()
        const appLocalePackages = new Set<string>()
        let original: EnvironmentOriginal = {}

        const shell = async(command: string[]): Promise<string> => {
            const output = String(await adb.getDevice(options.serial).shell(command).then(Utils.readAll))
            if (looksLikeFailure(output)) {
                throw new Error(output.trim().split('\n')[0])
            }
            return output
        }
        const read = (command: string[]) => shell(command).then(output => output.trim()).catch(() => undefined)

        async function rememberOriginal(step: EnvironmentStep['name']) {
            if (changed.has(step)) {
                return
            }
            if (step === 'timezone') {
                original.autoTimeZone = await read(['settings', 'get', 'global', 'auto_time_zone'])
                original.timezone = await read(['getprop', 'persist.sys.timezone'])
            }
            else if (step === 'nightMode') {
                original.nightMode = parseNightMode(await read(['cmd', 'uimode', 'night']) ?? '')
            }
        }

        router.on(DeviceEnvironmentMessage, async(channel, message) => {
            const reply = wireutil.reply(options.serial)
            try {
                const steps = planEnvironment(message, sdk.level)
                for (const step of steps) {
                    await rememberOriginal(step.name)
                    log.info('Changing %s', step.name)
                    for (const command of step.commands) {
                        await shell(command)
                    }
                    changed.add(step.name)
                    if (step.name === 'appLocale' && message.appLocalePackage) {
                        appLocalePackages.add(message.appLocalePackage)
                    }
                }
                transport.send([channel, reply.okay('success')])
            }
            catch (err: unknown) {
                if (!(err instanceof EnvironmentError)) {
                    log.warn('Unable to change the environment: %s', formatCaughtError(err))
                }
                transport.send([channel, reply.fail(formatCaughtError(err) || 'fail')])
            }
        })

        group.on('leave', async() => {
            if (!changed.size && !appLocalePackages.size) {
                return
            }
            log.info('Restoring the environment')
            for (const command of resetCommands(changed, original, appLocalePackages, sdk.level)) {
                await shell(command).catch((err: unknown) =>
                    log.warn('Unable to run "%s": %s', command.join(' '), formatCaughtError(err)))
            }
            changed.clear()
            appLocalePackages.clear()
            original = {}
        })

        return {}
    })
