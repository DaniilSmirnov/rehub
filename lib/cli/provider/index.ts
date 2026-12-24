import { fork, spawn } from 'child_process'
import ip from 'my-local-ip'
import os from 'os'
import path from 'path'
import provider from '../../units/provider/index.js'
import logger from '../../util/logger.js'
import {EmulatorPool, emulatorSerial, FIRST_CONSOLE_PORT} from '../../units/provider/emulator-pool.js'
import type {WorkerConnectRequest} from '../../units/provider/remote-devices/request.js'
import type { DeviceForkOverrides } from '../../units/provider/remote-devices/manager.js'
import type { CommandArguments } from '../types.js'
export const command = 'provider [serial..]'
export const describe = 'Start a provider unit.'
export const builder = function(yargs: import("yargs").Argv) {
    const defaultSerials: string[] = []
    return yargs
        .positional('serial', {type: 'string', array: true, default: defaultSerials})
        .env('DH')
        .option('adb-host', {
            describe: 'The ADB server host.',
            type: 'string',
            default: '127.0.0.1'
        })
        .option('adb-port', {
            describe: 'The ADB server port.',
            type: 'number',
            default: 5037
        })
        .option('adb-autostart', {
            describe: 'Automatically (re)start the ADB server if it is down or crashes. ' +
            'Only works when the ADB server runs on this host. Disabled by default.',
            type: 'boolean',
            default: false
        })
        .option('adb-path', {
            describe: 'Path to the adb binary used by --adb-autostart. ' +
            'Defaults to looking up `adb` in PATH.',
            type: 'string',
            default: 'adb'
        })
        .option('idle-device-reconnect', {
            describe: 'Force a reconnect of a device after it has been idle ' +
            '(not in use) for the specified number of minutes. 0 disables the feature.',
            type: 'number',
            default: 0
        })
        .option('allow-remote', {
            alias: 'R',
            describe: 'Whether to allow remote devices in STF. Highly ' +
            'unrecommended due to almost unbelievable slowness on the ADB side ' +
            'and duplicate device issues when used locally while having a ' +
            'cable connected at the same time.',
            type: 'boolean'
        })
        .option('boot-complete-timeout', {
            describe: 'How long to wait for boot to complete during device setup.',
            type: 'number',
            default: 60000
        })
        .option('cleanup', {
            describe: 'Attempt to reset the device between uses by uninstalling' +
            'apps, resetting accounts and clearing caches. Does not do a perfect ' +
            'job currently.',
            type: 'boolean',
            default: true
        })
        .option('cleanup-disable-bluetooth', {
            describe: 'Whether to disable Bluetooth during cleanup.',
            type: 'boolean',
            default: false
        })
        .option('cleanup-bluetooth-bonds', {
            describe: 'Whether to remove Bluetooth bonds during cleanup.',
            type: 'boolean',
            default: false
        })
        .option('cleanup-clear-packages', {
            describe: 'Packages whose data is cleared (pm clear) during cleanup, ' +
            'e.g. "--cleanup-clear-packages com.android.chrome". System packages are refused.',
            type: 'array',
            default: []
        })
        .option('cleanup-reset-settings', {
            describe: 'Whether to reset font size, animation scales and rotation during cleanup.',
            type: 'boolean',
            default: false
        })
        .option('cleanup-reboot-every', {
            describe: 'Reboot the device after every this many sessions as part of cleanup. 0 never.',
            type: 'number',
            default: 0
        })
        .option('emulator-avd', {
            describe: 'Android emulator (AVD name) to start and keep running; give it several ' +
            'times for several emulators. Each runs headless and read-only on its own console port ' +
            'from 5554 on, so it shows up as emulator-5554, emulator-5556 and so on.',
            type: 'string',
            array: true,
            default: [] as string[]
        })
        .option('emulator-binary', {
            describe: 'The emulator binary.',
            type: 'string',
            default: process.env.ANDROID_HOME ? path.join(process.env.ANDROID_HOME, 'emulator', 'emulator') : 'emulator'
        })
        .option('emulator-args', {
            describe: 'More arguments for every emulator, e.g. "-gpu swiftshader_indirect -memory 2048".',
            type: 'string',
            default: ''
        })
        .option('emulator-reset-on-release', {
            describe: 'Restart an emulator from its clean state each time a user releases it.',
            type: 'boolean',
            default: true
        })
        .option('cleanup-folder', {
            describe: 'Folder on the device whose contents are removed during cleanup, ' +
            'e.g. "--cleanup-folder /sdcard/Download /data/local/tmp". Can be given several times. ' +
            'System folders are refused.',
            type: 'string', array: true,
            default: []
        })
        .option('connect-processor', {type: 'string',
            alias: 'p',
            describe: 'Processor ZeroMQ ROUTER endpoint the forked devices connect to.',
            array: true,
            demandOption: true
        })
        .option('connect-url-pattern', {
            describe: 'The URL pattern to use for `adb connect`.',
            type: 'string',
            default: '${publicIp}:${publicPort}'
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
            type: 'boolean',
            default: false
        })
        .option('max-port', {
            describe: 'Highest port number for device workers to use.',
            type: 'number',
            default: 7700
        })
        .option('min-port', {
            describe: 'Lowest port number for device workers to use.',
            type: 'number',
            default: 7400
        })
        .option('mute-master', {
            describe: 'Whether to mute master volume.',
            choices: ['always', 'inuse', 'never'],
            default: 'never',
            coerce: (val: boolean ) => {
                if (val === true) {
                    return 'inuse' // For backwards compatibility.
                }
                if (val === false) {
                    return 'never' // For backwards compatibility.
                }
                return val
            }
        })
        .option('name', {
            alias: 'n',
            describe: 'An easily identifiable name for the UI and/or log output.',
            type: 'string',
            default: os.hostname()
        })
        .option('public-ip', {
            describe: 'The IP or hostname to use in URLs.',
            type: 'string',
            default: ip()
        })
        .option('screen-frame-rate', {
            describe: 'The frame rate (frames/s) to be used for screen transport on the network. ' +
            'Float value must be > 0.0 otherwise the default behavior is kept',
            type: 'number',
            default: Number(process.env.SCREEN_FRAME_RATE || 20)
        })
        .option('screen-jpeg-quality', {
            describe: 'The JPG quality to use for the screen.',
            type: 'number',
            default: Number(process.env.SCREEN_JPEG_QUALITY || 80)
        })
        .option('screen-grabber', {
            describe: 'The tool to be used for screen capture. ' +
            'Value must be either: minicap-bin (default) or minicap-apk',
            type: 'string',
            default: process.env.SCREEN_GRABBER || 'minicap-bin'
        })
        .option('screen-ping-interval', {
            describe: 'The interval at which to send ping messages to keep the ' +
            'screen WebSocket alive.',
            type: 'number',
            default: 30000
        })
        .option('screen-reset', {
            describe: 'Go back to home screen and reset screen rotation ' +
            'when user releases device.',
            type: 'boolean',
            default: true
        })
        .option('screen-ws-url-pattern', {
            describe: 'The URL pattern to use for the screen WebSocket.',
            type: 'string',
            default: 'ws://${publicIp}:${publicPort}' // using ws because we can't use wss on localhost
        })
        .option('storage-url', {
            alias: 'r',
            describe: 'The URL to the storage unit.',
            type: 'string',
            demandOption: true
        })
        .option('vnc-initial-size', {
            describe: 'The initial size to use for the experimental VNC server.',
            type: 'string',
            default: '600x800',
            coerce: function(val: string) {
                return val.split('x').map(Number)
            }
        })
        .option('need-scrcpy', {
            describe: 'Stream the screen as H.264 with scrcpy instead of JPEG frames with minicap. ' +
            'Falls back to minicap when scrcpy cannot start. Needs WebCodecs in the browser.',
            type: 'boolean',
            default: false
        })
        .option('scrcpy-bit-rate', {
            describe: 'Video bit rate (bits/s) of the scrcpy screen stream at screen quality 80, ' +
            'the highest in the UI; lower qualities scale it down.',
            type: 'number',
            default: Number(process.env.SCRCPY_BIT_RATE || 4000000)
        })
        .option('vnc-port', {
            describe: 'Port allocated to VNC connections.',
            type: 'number',
            demandOption: true,
            default: 5900
        })
        .option('device-name', {
            describe: 'Device name',
            type: 'string',
            default: ''
        })
        .option('device-type', {
            describe: 'Device type',
            type: 'string',
            default: 'Android'
        })
        .option('host', {
            describe: 'Provider hostname.',
            type: 'string',
            demandOption: true,
            default: '127.0.0.1'
        })
        .option('url-without-adb-port', {
            describe: 'If there isnt adbPort in DB use baseUrl.',
            type: 'boolean',
            default: true
        })
        .option('device-code', {
            describe: 'device pin or graph code needed for device unlock',
            type: 'string',
            default: '0000'
        })
        .option('silent', {
            describe: 'Expose devices by direct provider/serial link without registering them in MongoDB.',
            type: 'boolean',
            default: false
        })
        .option('silent-allowed-email', {
            describe: 'Email allowed to access a silent device (repeatable; empty allows all authenticated users).',
            type: 'string', array: true,
            string: true,
            default: []
        })
        .option('secret', {
            describe: 'The secret to use for auth JSON Web Tokens. Anyone who ' +
                'knows this token can freely enter the system if they want, so keep ' +
                'it safe.',
            type: 'string',
            default: process.env.SECRET || 'kute kittykat',
            demandOption: true
        })
        .option('disable-logs-over-wire', {
            describe: 'Disable sending logs over wire',
            type: 'boolean',
            default: false
        })
        .option('enable-api', {
            describe: 'Start the HTTP API for connecting remote ADB, VNC and Tizen devices on demand.',
            type: 'boolean',
            default: false
        })
        .option('api-host', {
            describe: 'Address the provider API listens on.',
            type: 'string',
            default: '127.0.0.1'
        })
        .option('api-token', {
            describe: 'Bearer token for the provider API. Required outside loopback.',
            type: 'string'
        })
        .option('api-port', {
            describe: 'Port the provider API listens on.',
            type: 'number',
            default: 7130
        })
        .option('api-recovery-timeout', {
            describe: 'Seconds an API device may stay offline or without a working device process ' +
                'before it is disconnected.',
            type: 'number',
            default: 30
        })
        .epilog('Each option can be be overwritten with an environment variable ' +
        'by converting the option to uppercase, replacing dashes with ' +
        'underscores and prefixing it with `STF_PROVIDER_` (e.g. ' +
        '`STF_PROVIDER_NAME`).')
}

/*
 * Arguments of a forked device worker. Devices connected through the provider
 * API carry their own settings in `overrides`.
 */
export const deviceArgs = function(argv: CommandArguments<typeof builder>, serial: string, ports: number[], processorEndpoint: string, overrides?: DeviceForkOverrides) {
    const silent = overrides?.silent ?? argv.silent
    const silentAllowedEmail = overrides?.silentAllowedEmail ?? argv.silentAllowedEmail
    return [
        'device',
        ...silentAllowedEmail.flatMap((email ) => ['--silent-allowed-email', email]),
        '--serial', serial,
        '--device-name', argv.deviceName,
        '--provider', argv.name,
        '--screen-port', ports[0],
        '--connect-port', ports[1],
        '--vnc-port', argv.vncPort,
        '--public-ip', argv.publicIp,
        '--group-timeout', overrides?.groupTimeout ?? argv.groupTimeout,
        '--storage-url', argv.storageUrl,
        '--adb-host', argv.adbHost,
        '--adb-port', argv.adbPort,
        '--screen-frame-rate', argv.screenFrameRate,
        '--screen-jpeg-quality', argv.screenJpegQuality,
        '--screen-grabber', argv.screenGrabber,
        '--screen-ping-interval', argv.screenPingInterval,
        '--screen-ws-url-pattern', argv.screenWsUrlPattern,
        '--connect-url-pattern', argv.connectUrlPattern,
        '--heartbeat-interval', argv.heartbeatInterval,
        '--boot-complete-timeout', argv.bootCompleteTimeout,
        '--vnc-initial-size', argv.vncInitialSize.join('x'),
        '--mute-master', argv.muteMaster,
        '--need-scrcpy', argv.needScrcpy,
        '--scrcpy-bit-rate', argv.scrcpyBitRate,
        '--host', argv.host,
        '--url-without-adb-port', argv.urlWithoutAdbPort,
        '--device-code', argv.deviceCode,
        '--secret', argv.secret,
        '--disable-logs-over-wire', argv.disableLogsOverWire,
        '--silent', silent,
        '--cleanup', argv.cleanup,
        '--cleanup-disable-bluetooth', argv.cleanupDisableBluetooth,
        '--cleanup-bluetooth-bonds', argv.cleanupBluetoothBonds,
        '--cleanup-reset-settings', argv.cleanupResetSettings,
        '--cleanup-reboot-every', argv.cleanupRebootEvery,
        '--emulator-reset-on-release', !!argv.emulatorResetOnRelease && emulatorSerials(argv).includes(serial),
        '--screen-reset', argv.screenReset,
        '--lock-rotation', argv.lockRotation,
        '--connect-processor', processorEndpoint
    ]
        .concat(overrides?.groupId ? ['--group-id', overrides.groupId] : [])
        .concat(overrides?.connectUrl ? ['--connect-url', overrides.connectUrl] : [])
        .concat(overrides?.hideHeader ? ['--hide-header'] : [])
        .concat(argv.cleanupFolder?.length ? ['--cleanup-folder', ...argv.cleanupFolder] : [])
        .concat(argv.cleanupClearPackages?.length ? ['--cleanup-clear-packages', ...argv.cleanupClearPackages] : [])
}
/*
 * Command line of the worker of a VNC or Tizen device connected through the
 * provider API. A VNC password goes through the environment, never argv.
 */
export const workerCommand = function(argv: CommandArguments<typeof builder>, serial: string, request: WorkerConnectRequest, ports: number[], processorEndpoint: string) {
    const common = [
        '--serial', serial,
        '--provider', argv.name,
        '--public-ip', argv.publicIp,
        '--storage-url', argv.storageUrl,
        '--connect-processor', processorEndpoint,
        '--group-timeout', request.idleTtl ?? argv.groupTimeout,
        '--heartbeat-interval', argv.heartbeatInterval
    ].concat(request.name ? ['--device-name', request.name] : [])

    if (request.type === 'tizen') {
        return {
            args: [
                'tizen-device', ...common,
                '--device-host', request.host,
                '--device-port', request.port,
                '--public-port', ports[0],
                '--connect-port', ports[1],
                '--app-inspect-port', ports[2],
                '--connect-url-pattern', argv.connectUrlPattern,
                '--update-ws-url-pattern', argv.screenWsUrlPattern
            ],
            env: {}
        }
    }

    return {
        args: [
            'vnc-device', ...common,
            '--device-url', request.host,
            '--vnc-port', request.port,
            '--screen-port', ports[0],
            '--screen-ws-url-pattern', argv.screenWsUrlPattern,
            '--screen-jpeg-quality', argv.screenJpegQuality,
            '--screen-ping-interval', argv.screenPingInterval,
            '--lock-rotation', argv.lockRotation,
            '--secret', argv.secret,
            '--host', argv.host
        ]
            .concat(request.os ? ['--device-os', request.os] : [])
            .concat(request.model ? ['--device-type', request.model] : []),
        env: request.password !== undefined ? {DH_DEVICE_PASSWORD: request.password} : {}
    }
}

// The serials of the emulators the provider runs, in the order of --emulator-avd
export const emulatorSerials = (argv: {emulatorAvd?: string[]}): string[] =>
    (argv.emulatorAvd ?? []).map((_avd: string, index: number) => emulatorSerial(FIRST_CONSOLE_PORT + index * 2))

export const handler = async function(argv: CommandArguments<typeof builder>): globalThis.Promise<void> {
    const cli = path.resolve(import.meta.dirname, '..')
    function range(from: number, to: number) {
        const items: number[] = []
        for (let i = from; i <= to; ++i) {
            items.push(i)
        }
        return items
    }
     await (provider({
        name: argv.name,
        killTimeout: 30000,
        ports: range(argv.minPort, argv.maxPort),
        emulators: argv.emulatorAvd?.length ? new EmulatorPool({
            binary: argv.emulatorBinary,
            avds: argv.emulatorAvd.map(String),
            extraArgs: String(argv.emulatorArgs ?? '').split(/\s+/).filter(Boolean),
        }, {
            spawn: (binary, args) => spawn(binary, args, {stdio: 'ignore'}),
            now: () => Date.now(),
            setTimeout: (fn, ms) => setTimeout(fn, ms),
            clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
            log: logger.createLogger('provider:emulators'),
        }) : null,
        filter: function(serial) {
            return argv.serial === undefined || argv.serial.length === 0 || argv.serial.indexOf(serial) !== -1
        },
        allowRemote: argv.allowRemote ?? false,
        fork: function(serial, ports, processorEndpoint, overrides) {
            return fork(cli, deviceArgs(argv, serial, ports, processorEndpoint, overrides).map(String))
        },
        forkWorker: function(serial, request, ports, processorEndpoint) {
            const {args, env} = workerCommand(argv, serial, request, ports, processorEndpoint)
            return fork(cli, args.map(String), {env: {...process.env, ...env}})
        },
        endpoints: {
            processor: argv.connectProcessor
        },
        adbHost: argv.adbHost,
        adbPort: argv.adbPort,
        adbAutostart: argv.adbAutostart,
        adbPath: argv.adbPath,
        idleDeviceReconnect: argv.idleDeviceReconnect,
        deviceType: argv.deviceType,
        api: argv.enableApi ? {
            host: argv.apiHost,
            token: argv.apiToken,
            port: argv.apiPort,
            recoveryTimeoutMs: argv.apiRecoveryTimeout * 1000
        } : null
    })); return
}
