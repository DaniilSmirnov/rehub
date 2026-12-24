import {errorMessage as formatCaughtError} from '../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import os from 'os'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import heartbeat from '../base-device/plugins/heartbeat.js'
import solo from '../base-device/plugins/solo.js'
import probe from './plugins/probe.js'
import stream from './plugins/screen/stream.js'
import capture from './plugins/screen/capture.js'
import service from './plugins/service.js'
import browser from './plugins/browser.js'
import airplane from './plugins/airplane.js'
import environment from './plugins/environment.js'
import screenRecord from './plugins/screen/record.js'
import clipboard from './plugins/clipboard.js'
import install from './plugins/install.js'
import logcat from './plugins/logcat.js'
import mute from './plugins/mute.js'
import shell from './plugins/shell.js'
import touch from './plugins/touch/index.js'

import wireutil from '../../wire/util.js'
import {
DeviceAbsentMessage,
DeviceIntroductionMessage,
DeviceRegisteredMessage,
ProviderMessage
} from "../../wire/wire.js"
import router from '../base-device/support/router.js'
import transport from '../base-device/support/transport.js'
import emulatorReset from './plugins/emulator-reset.js'
import bluetooth from './plugins/bluetooth.js'
import cleanup from './plugins/cleanup.js'
import connect from './plugins/connect.js'
import filesystem from './plugins/filesystem.js'
import group from './plugins/group.js'
import mobileService from './plugins/mobile-service.js'
import reboot from './plugins/reboot.js'
import remotedebug from './plugins/remotedebug.js'
import ringer from './plugins/ringer.js'
import sd from './plugins/sd.js'
import wifi from './plugins/wifi.js'
import { trackModuleReadyness } from './readyness.js'
import adb from './support/adb.js'

export default (async function<Options extends import('../../types/device-options.js').DeviceOptions>(options: Options) {
    return syrup.serial()
        .dependency(transport)
        .dependency(adb)
        .dependency(router)
        .dependency(trackModuleReadyness('solo', solo))
        .dependency(trackModuleReadyness('probe', probe))
        .define(async(options, transport, adb, router, solo) => {
            logger.setGlobalIdentifier(options.serial)
            const log = logger.createLogger('device')
            log.info('Preparing device')

            // Every device self-registers over its own DEALER.
            // The DEALER's routing identity is deviceKey(providerName, serial),
            // which is what the processor uses to derive presence.
            const providerName = options.provider ?? os.hostname()
            const type = await adb.getDevice(options.serial).getState()

            let registerListener: (() => void) | null = null
            const waitRegister = Promise.race([
                new Promise<boolean>(resolve =>
                    router.on(DeviceRegisteredMessage, registerListener = () => resolve(true))
                ),
                new Promise((_, reject) =>
                    setTimeout(() => reject(`Registration for device ${options.serial} failed`), 15000))
            ])

            transport?.send([
                wireutil.global,
                wireutil.pack(DeviceIntroductionMessage, {
                    serial: options.serial,

                    status: wireutil.toDeviceStatus(type === 'emulator' ? 'device' : type),
                    provider: ProviderMessage.create({
                        channel: solo.channel,
                        name: providerName
                    }),
                    silent: options.silent,
                    groupId: options.groupId
                })
            ])

            await waitRegister
            router.removeListener(DeviceRegisteredMessage, registerListener!)
            registerListener = null

            lifecycle.observeFatal(() => {
                transport.send([
                    wireutil.global,
                    wireutil.pack(DeviceAbsentMessage, {
                        serial: options.serial,
                        presenceChangedAt: Date.now()
                    })
                ])
            })

            return syrup.serial()
                .dependency(trackModuleReadyness('group', group))
                .dependency(trackModuleReadyness('heartbeat', heartbeat))
                .dependency(trackModuleReadyness('stream', stream))
                .dependency(trackModuleReadyness('capture', capture))
                .dependency(trackModuleReadyness('service', service))
                .dependency(trackModuleReadyness('browser', browser))
                .dependency(trackModuleReadyness('airplane', airplane))
                .dependency(trackModuleReadyness('environment', environment))
                .dependency(trackModuleReadyness('screenRecord', screenRecord))
                .dependency(trackModuleReadyness('clipboard', clipboard))
                .dependency(trackModuleReadyness('logcat', logcat))
                .dependency(trackModuleReadyness('mute', mute))
                .dependency(trackModuleReadyness('shell', shell))
                .dependency(trackModuleReadyness('touch', touch))
                .dependency(trackModuleReadyness('install', install))
                .dependency(trackModuleReadyness('cleanup', cleanup))
                .dependency(trackModuleReadyness('emulatorReset', emulatorReset))
                .dependency(trackModuleReadyness('reboot', reboot))
                .dependency(trackModuleReadyness('connect', connect))
                .dependency(trackModuleReadyness('ringer', ringer))
                .dependency(trackModuleReadyness('wifi', wifi))
                .dependency(trackModuleReadyness('bluetooth', bluetooth))
                .dependency(trackModuleReadyness('sd', sd))
                .dependency(trackModuleReadyness('filesystem', filesystem))
                .dependency(trackModuleReadyness('mobileService', mobileService))
                .dependency(trackModuleReadyness('remotedebug', remotedebug))
                .define((options, group, _heartbeat, _stream, _capture, service) => {
                    // The screen was woken up to start the service. An idle device keeps
                    // it off, as after a release; joining wakes it up again
                    group.get().catch(() => {
                        service.sendCommand('settings put system screen_brightness_mode 0')
                        service.sendCommand('settings put system screen_brightness 0')
                        service.sendCommand('input keyevent 223') // KEYCODE_SLEEP
                    })

                    if (process.send) {
                        // Only if we have a parent process
                        process.send('ready')

                        /*
                         * Tell the provider whether the device is rented out.
                         * The provider pauses ADB health checks and idle
                         * reconnects while a device is busy, so it never
                         * interferes with an active session.
                         */
                        const reportState = (state: 'busy' | 'idle', email?: string, reason?: string) => {
                            try {
                                process.send?.({
                                    type: 'device-state',
                                    serial: options.serial,
                                    state,
                                    email,
                                    reason
                                })
                            }
                            catch (err: unknown) {
                                log.warn('Failed to report "%s" state: %s', state, formatCaughtError(err))
                            }
                        }

                        group.on('join', e => reportState('busy', e.owner.email))
                        group.on('leave', (owner, reason) => reportState('idle', owner.email, reason))
                    }
                    log.info('Fully operational')
                    return solo.poke()
                })
                .consume(options)
        })
        .consume(options)
        .catch((err) => {
            if (err.stack?.includes('no service started')) {
                return lifecycle.graceful(err.stack)
            }
            lifecycle.fatal(`Setup had an error ${err.stack || err.message}`)
        })
})
