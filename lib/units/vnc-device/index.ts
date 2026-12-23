import syrup from '@devicefarmer/stf-syrup'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import heartbeat from '../base-device/plugins/heartbeat.js'
import transport from '../base-device/support/transport.js'
import group from './plugins/group.js'
import info from './plugins/info/index.js'
import plogger from './plugins/logger.js'
import stream from './plugins/screen/stream.js'
import solo from './plugins/solo.js'


export default function(options: { serial: string; provider: string; publicIp: string; endpoints: {processor: string[]}; groupTimeout: number; storageUrl: string; screenJpegQuality: number; screenPingInterval: number; screenPort: number; screenWsUrlPattern: string; connectUrlPattern: string; vncPort: number; mjpegPort?: number; vncConnectTimeout: number; vncMaxFps: number; secret: string; deviceUrl: string; deviceOs: string; devicePassword: string; deviceType: string; heartbeatInterval: number; lockRotation?: boolean; cleanup?: boolean; screenReset?: boolean; deviceName?: string; host: string }) {
    // Show serial number in logs
    logger.setGlobalIdentifier(options.serial)

    return syrup.serial()
        .dependency(plogger)
        .define(function(options) {
            const log = logger.createLogger('vnc-device')
            log.info('Preparing VNC device %s at %s:%s', options.serial, options.deviceUrl, options.vncPort ?? options.mjpegPort ?? 5900)

            return syrup.serial()
                .dependency(heartbeat)
                .dependency(solo)
                .dependency(info)
                .dependency(transport)
                .dependency(group)
                .dependency(stream)
                .define(function(options, heartbeat, solo) {
                    if (process.send) {
                        process.send('ready')
                    }
                    try {
                        solo.poke()
                    }
                    catch(err: unknown) {
                        log.error('err :', err)
                    }
                })
                .consume(options)
        })
        .consume(options)
        .catch((err) => {
            lifecycle.fatal(err)
        })
}
