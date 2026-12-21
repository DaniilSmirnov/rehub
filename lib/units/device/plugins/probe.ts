import syrup from '@devicefarmer/stf-syrup'
import wireutil from '../../../wire/util.js'
import transport from '../../base-device/support/transport.js'
import router from '../../base-device/support/router.js'
import identity from './util/identity.js'
import {DeviceDisplayMessage, DeviceIdentityMessage, DevicePhoneMessage, ProbeMessage} from '../../../wire/wire.js'

// Answers the processor's probe with what the Android device is. The channel and readiness
// come from the shared base-device solo plugin.
export default syrup.serial()
    .dependency(transport)
    .dependency(router)
    .dependency(identity)
    .define((options: {serial: string}, transport: any, router: any, identity: any) => {
        router.on(ProbeMessage, () => {
            transport.send([
                wireutil.global,
                wireutil.pack(DeviceIdentityMessage, {
                    serial: options.serial,
                    platform: identity.platform,
                    manufacturer: identity.manufacturer,
                    operator: identity.operator || undefined,
                    model: identity.model,
                    version: identity.version,
                    abi: identity.abi,
                    sdk: identity.sdk,
                    display: DeviceDisplayMessage.create(identity.display),
                    phone: DevicePhoneMessage.create(identity.phone),
                    product: identity.product,
                    cpuPlatform: identity.cpuPlatform,
                    openGLESVersion: identity.openGLESVersion,
                    marketName: identity.marketName,
                    macAddress: identity.macAddress,
                    ram: identity.ram + '',
                }),
            ])
        })
    })
