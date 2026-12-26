import vncDevice from '../../units/vnc-device/index.js'
import type { CommandArguments } from '../types.js'
export const command = 'vnc-device'

export const describe = 'Start a provider for a compatible VNC/RFB device.'


export function builder(yargs: import("yargs").Argv) {
    return yargs
        .option('cleanup', {type: 'boolean', default: false})
        .option('screen-reset', {type: 'boolean', default: false})
        // A provider passes the VNC password as DH_DEVICE_PASSWORD: argv is visible to every local user
        .env('DH')
        .option('connect-processor', {type: 'string',
            alias: 'p',
            describe: 'Processor ZeroMQ ROUTER endpoint to connect to.',
            array: true,
            demandOption: true
        })
        .option('connect-url-pattern', {
            describe: 'The URL pattern to use for `adb connect`.',
            type: 'string',
            default: '${publicIp}:${connectPort}'
        })
        .option('group-timeout', {
            alias: 't',
            describe: 'Timeout in seconds for automatic release of inactive devices.',
            type: 'number',
            default: 900
        })
        .option('heartbeat-interval', {
            describe: 'Send interval in milliseconds for heartbeat messages.',
            type: 'number',
            default: 10000
        })
        .option('lock-rotation', {
            describe: 'Whether to lock rotation when devices are being used. ' +
      'Otherwise changing device orientation may not always work due to ' +
      'sensitive sensors quickly or immediately reverting it back to the ' +
      'physical orientation.',
            type: 'boolean'
        })
        .option('provider', {
            alias: 'n',
            describe: 'Name of the provider.',
            type: 'string',
            demandOption: true
        })
        .option('public-ip', {
            describe: 'The IP or hostname to use in URLs.',
            type: 'string',
            demandOption: true
        })
        .option('screen-jpeg-quality', {
            describe: 'The JPG quality to use for the screen.',
            type: 'number',
            default: Number(process.env.SCREEN_JPEG_QUALITY || 80)
        })
        .option('screen-ping-interval', {
            describe: 'The interval at which to send ping messages to keep the ' +
      'screen WebSocket alive.',
            type: 'number',
            default: 30000
        })
        .option('screen-port', {
            describe: 'Port allocated to the screen WebSocket.',
            type: 'number',
            demandOption: true
        })
        .option('screen-ws-url-pattern', {
            describe: 'The URL pattern to use for the screen WebSocket.',
            type: 'string',
            default: 'ws://${publicIp}:${publicPort}'
        })
        .option('serial', {
            describe: 'Unique stable identifier of the VNC device.',
            type: 'string',
            demandOption: true
        })
        .option('storage-url', {
            alias: 'r',
            describe: 'The URL to the storage unit.',
            type: 'string',
            demandOption: true
        })
        .option('vnc-port', {
            describe: 'The port where vnc is started.',
            type: 'number',
            default: 5900
        })
        .option('device-url', {
            alias: 'vnc-host',
            describe: 'VNC server hostname or IP address (including IPv6).',
            type: 'string',
            default: '127.0.0.1',
            demandOption: true
        })
        .option('device-name', {
            describe: 'Device name',
            type: 'string',
            default: 'Generic VNC Device'
        })
        .option('device-os', {
            describe: 'Device os',
            type: 'string',
            default: 'VNC Device'
        })
        .option('device-password', {
            alias: 'vnc-password',
            describe: 'VNC password. Omit for servers without authentication.',
            type: 'string',
            default: process.env.VNC_PASSWORD
        })
        .option('device-type', {
            describe: 'device type',
            type: 'string',
            default: 'VNC'
        })
        .option('vnc-connect-timeout', {
            describe: 'VNC handshake timeout in milliseconds.',
            type: 'number',
            default: 10000
        })
        .option('vnc-max-fps', {
            describe: 'Maximum JPEG frame rate.',
            type: 'number',
            default: 15
        })
        .option('secret', {
            describe: 'JWT secret shared with the API and WebSocket units.',
            type: 'string',
            default: process.env.SECRET,
            demandOption: true
        })
        .option('host', {
            describe: 'Provider hostname.',
            type: 'string',
            demandOption: true,
            default: '127.0.0.1'
        })
        .check((argv ) => {
            for (const key of ['vnc-port', 'screen-port'] as const) {
                if (!Number.isInteger(argv[key]) || argv[key] < 1 || argv[key] > 65535) {
                    throw new Error(`${key} must be a port between 1 and 65535`)
                }
            }
            for (const key of ['vnc-connect-timeout', 'screen-ping-interval', 'heartbeat-interval', 'group-timeout'] as const) {
                if (!Number.isFinite(argv[key]) || argv[key] <= 0) {
                    throw new Error(`${key} must be positive`)
                }
            }
            if (!Number.isFinite(argv['screen-jpeg-quality']) || argv['screen-jpeg-quality'] < 1 || argv['screen-jpeg-quality'] > 100 ||
                !Number.isFinite(argv['vnc-max-fps']) || argv['vnc-max-fps'] < 1 || argv['vnc-max-fps'] > 60) {
                throw new Error('JPEG quality must be 1–100 and VNC frame rate 1–60')
            }
            return true
        })
}

export function handler(argv: CommandArguments<typeof builder>) {
    return vncDevice({
        serial: argv.serial,
        provider: argv.provider,
        publicIp: argv.publicIp,
        endpoints: {
            processor: argv.connectProcessor
        },
        groupTimeout: argv.groupTimeout * 1000, // change to ms
        storageUrl: argv.storageUrl,
        screenJpegQuality: argv['screen-jpeg-quality'],
        screenPingInterval: argv.screenPingInterval,
        screenPort: argv.screenPort,
        screenWsUrlPattern: argv.screenWsUrlPattern,
        connectUrlPattern: argv.connectUrlPattern,
        vncPort: argv.vncPort,
        mjpegPort: argv.vncPort,
        vncConnectTimeout: argv.vncConnectTimeout,
        vncMaxFps: argv['vnc-max-fps'],
        secret: argv.secret,
        deviceUrl: argv.deviceUrl,
        deviceOs: argv.deviceOs,
        devicePassword: argv.devicePassword,
        deviceType: argv.deviceType,
        heartbeatInterval: argv.heartbeatInterval,
        lockRotation: argv.lockRotation,
        cleanup: argv.cleanup,
        screenReset: argv.screenReset,
        deviceName: argv.deviceName,
        host: argv.host
    })
}
export default {
    command,
    describe,
    builder,
    handler
}
