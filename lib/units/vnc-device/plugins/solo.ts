import {requireOptions} from '../../../types/device-options.js'
import syrup from '@devicefarmer/stf-syrup'
import crypto from 'node:crypto'
import wireutil from '../../../wire/util.js'
import {
DeviceIntroductionMessage,
DevicePresentMessage,
DeviceReadyMessage,
DeviceRegisteredMessage,
ProbeMessage
} from '../../../wire/wire.js'
import router from '../../base-device/support/router.js'
import transport from '../../base-device/support/transport.js'
import info from './info/index.js'

export default syrup.serial()
    .dependency(transport)
    .dependency(router)
    .dependency(info)
    .define((rawOptions, transport, router, info) => {
        requireOptions(rawOptions, ['screenWsUrlPattern'])
        const options = rawOptions
        const channel = crypto.createHash('sha1').update(options.serial).digest('base64')
        router.on(ProbeMessage, () => info.manageDeviceInfo())
        // The processor persists the introduction before acknowledging it. Publish
        // identity and readiness only after that record exists.
        router.on(DeviceRegisteredMessage, () => {
            info.manageDeviceInfo()
            transport.send([wireutil.global,
                wireutil.pack(DevicePresentMessage, {serial: options.serial})])
            transport.send([wireutil.global,
                wireutil.pack(DeviceReadyMessage, {serial: options.serial, channel})])
        })
        return {
            channel,
            poke() {
                transport.send([wireutil.global,
                    wireutil.pack(DeviceIntroductionMessage, {
                        serial: options.serial,
                        status: wireutil.toDeviceStatus('device'),
                        provider: {channel, name: options.provider},
                        deviceType: options.deviceType || 'VNC'
                    })])
            }
        }
    })
