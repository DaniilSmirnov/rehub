import crypto from 'node:crypto'
import syrup from '@devicefarmer/stf-syrup'
import wireutil from '../../../wire/util.js'
import transport from '../../base-device/support/transport.js'
import router from '../../base-device/support/router.js'
import info from './info/index.js'
import {DeviceIntroductionMessage, DeviceRegisteredMessage, DevicePresentMessage,
    DeviceReadyMessage, ProbeMessage} from '../../../wire/wire.js'

export default syrup.serial()
    .dependency(transport)
    .dependency(router)
    .dependency(info)
    .define((options, transport, router, info) => {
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
