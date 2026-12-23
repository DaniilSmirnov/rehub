import syrup from '@devicefarmer/stf-syrup'
import logger from '../../util/logger.js'
import lifecycle from '../../util/lifecycle.js'
import heartbeat from '../base-device/plugins/heartbeat.js'
import solo from './plugins/solo.js'
import info from './plugins/info/index.js'
import transport from '../base-device/support/transport.js'
import group from '../base-device/plugins/group.js'
import stream from './plugins/screen/stream.js'
import plogger from './plugins/logger.js'


export default function(options: any) {
    // Show serial number in logs
    logger.setGlobalIdentifier(options.serial)

    return syrup.serial()
        .dependency(plogger)
        .define(function(options: any) {
            const log = logger.createLogger('vnc-device')
            log.info('Preparing VNC device %s at %s:%s', options.serial, options.deviceUrl, options.vncPort ?? options.mjpegPort ?? 5900)

            return syrup.serial()
                .dependency(heartbeat)
                .dependency(solo)
                .dependency(info)
                .dependency(transport)
                .dependency(group)
                .dependency(stream)
                .define(function(options: any, _heartbeat: unknown, solo: any) {
                    if (process.send) {
                        process.send('ready')
                    }
                    try {
                        solo.poke()
                    }
                    catch (err: any) {
                        log.error('Failed to introduce the device: %s', err?.message)
                    }
                })
                .consume(options)
        })
        .consume(options)
        .catch((err: any) => {
            lifecycle.fatal(err)
        })
}
