import syrup from '@devicefarmer/stf-syrup'
import lifecycle from '../../../util/lifecycle.js'
import logger from '../../../util/logger.js'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import transport from '../../base-device/support/transport.js'
import group from './group.js'

export default syrup.serial()
    .dependency(transport)
    .dependency(group)
    .define(function(options, transport, group) {
        const log = logger.createLogger('device:plugins:notifier')

        const setDeviceTemporaryUnavailable = function(err: Error) {
            log.warn('Device temporarily unavailable: %s', err)
            group.get()
                .then((currentGroup) => {
                    transport.send([
                        currentGroup.group,
                        wireutil.envelope(new wire.TemporarilyUnavailableMessage(
                            options.serial
                        ))
                    ])
                })
                .catch((err ) => {
                    log.error('Cannot set device temporary unavailable', err)
                })
        }

        const setDeviceAbsent = function(err: Error & {statusCode?: number}) {
            if (err.statusCode) {
                transport.send([
                    wireutil.global,
                    wireutil.envelope(new wire.DeviceStatusMessage(
                        options.serial,
                        1
                    ))
                ])
            }
            else {
                transport.send([
                    wireutil.global,
                    wireutil.envelope(new wire.DeviceAbsentMessage(
                        options.serial
                    ))
                ])
            }

            lifecycle.graceful(err)
        }

        return {setDeviceTemporaryUnavailable, setDeviceAbsent}
    })
