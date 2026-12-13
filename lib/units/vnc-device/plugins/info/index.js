import syrup from '@devicefarmer/stf-syrup'
import wireutil from '../../../../wire/util.js'
import transport from '../../../base-device/support/transport.js'
import {screenWsUrl} from '../../../base-device/support/screen-ws-url.js'
import {DeviceIdentityMessage, DeviceDisplayMessage, DevicePhoneMessage} from '../../../../wire/wire.js'

export default syrup.serial()
    .dependency(transport)
    .define((options, transport) => {
        const display = DeviceDisplayMessage.create({
            width: 1, height: 1, density: 1, xdpi: 96, ydpi: 96,
            fps: options.vncMaxFps ?? 15,
            url: screenWsUrl(options)
        })
        return {
            display,
            manageDeviceInfo() {
                transport.send([
                    wireutil.global,
                    wireutil.pack(DeviceIdentityMessage, {
                        serial: options.serial,
                        platform: options.deviceOs || 'VNC',
                        manufacturer: 'VNC',
                        model: options.deviceName || 'Generic VNC Device',
                        marketName: options.deviceName || 'Generic VNC Device',
                        product: options.deviceType || 'VNC',
                        version: '', abi: '', sdk: '',
                        display,
                        phone: DevicePhoneMessage.create()
                    })
                ])
            }
        }
    })
