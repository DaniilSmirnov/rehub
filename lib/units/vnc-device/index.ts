import {errorMessage as formatCaughtError} from '../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import heartbeat from '../base-device/plugins/heartbeat.js'
import transport from '../base-device/support/transport.js'
import group from '../base-device/plugins/group.js'
import info from './plugins/info/index.js'
import stream from './plugins/screen/stream.js'
import plogger from './plugins/logger.js'
import solo from './plugins/solo.js'


export interface VncDeviceOptions {
    serial: string
    provider: string
    publicIp: string
    endpoints: {processor: string[]}
    groupTimeout: number
    storageUrl: string
    screenJpegQuality: number
    screenPingInterval: number
    screenPort: number
    screenWsUrlPattern: string
    connectUrlPattern: string
    vncPort: number
    mjpegPort?: number
    vncConnectTimeout: number
    vncMaxFps: number
    secret: string
    deviceUrl: string
    deviceOs: string
    devicePassword?: string
    deviceType: string
    heartbeatInterval: number
    lockRotation?: boolean
    cleanup?: boolean
    screenReset?: boolean
    deviceName?: string
    host: string
}

export default function(options: VncDeviceOptions) {
    // Show serial number in logs
    logger.setGlobalIdentifier(options.serial)

    return syrup.serial<VncDeviceOptions>()
        .dependency(plogger)
        .define(function(options) {
            const log = logger.createLogger('vnc-device')
            log.info('Preparing VNC device %s at %s:%s', options.serial, options.deviceUrl, options.vncPort ?? options.mjpegPort ?? 5900)

            return syrup.serial<VncDeviceOptions>()
                .dependency(heartbeat)
                .dependency(solo)
                .dependency(info)
                .dependency(transport)
                .dependency(group)
                .dependency(stream)
                .define(function(_options, _heartbeat, solo) {
                    if (process.send) {
                        process.send('ready')
                    }
                    try {
                        solo.poke()
                    }
                    catch (err: unknown) {
                        log.error('Failed to introduce the device: %s', formatCaughtError(err))
                    }
                })
                .consume(options)
        })
        .consume(options)
        .catch((err: unknown) => {
            lifecycle.fatal(err instanceof Error ? err : String(err))
        })
}
