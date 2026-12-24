import {isRecord} from '../../../util/validation.js'
import type { MessageType } from '@protobuf-ts/runtime'
import _ from 'lodash'
import {
    ShellCommandMessage,
    KeyDownMessage,
    KeyUpMessage,
    KeyPressMessage,
    TouchDownMessage,
    TouchMoveMessage,
    TouchMoveIosMessage,
    TouchUpMessage,
    TouchCommitMessage,
    TouchResetMessage,
    GestureStartMessage,
    GestureStopMessage,
    TypeMessage,
    TapDeviceTreeElement,
    RotateMessage,
    ChangeQualityMessage,
    ShellKeepAliveMessage,
    UninstallIosMessage,
    UnlockDeviceMessage,
    DashboardOpenMessage,
    AirplaneSetMessage,
    DeviceEnvironmentMessage,
    ScreenRecordStartMessage,
    ScreenRecordStopMessage,
    PasteMessage,
    CopyMessage,
    PhysicalIdentifyMessage,
    RebootMessage,
    SdStatusMessage,
    RingerSetMessage,
    RingerGetMessage,
    WifiSetEnabledMessage,
    WifiGetStatusMessage,
    BluetoothSetEnabledMessage,
    BluetoothGetStatusMessage,
    BluetoothCleanBondedMessage,
    GetIosTreeElements,
    InstallMessage,
    UninstallMessage,
    LaunchDeviceApp,
    GetInstalledApplications,
    KillDeviceApp,
    TerminateDeviceApp,
    GetAppAssetsList,
    GetAppAsset,
    GetAppHTML,
    GetAppInspectServerUrl,
    LogcatStartMessage,
    LogcatStopMessage,
    ConnectStartMessage,
    ConnectStopMessage,
    BrowserOpenMessage,
    BrowserClearMessage,
    FileSystemGetMessage,
    ScreenCaptureMessage,
    FileSystemListMessage
} from '../../../wire/wire.js'
import { parseLogcatFilters } from './logcatFilters.js'

export interface DeviceCommandOptions {
    timeout?: number
    requireOwned?: boolean
}

export interface DeviceGroupRequest {
    timeout?: number
    requirements: Record<string, {value: string; match: 'semver' | 'glob' | 'exact'}>
}

/** Routing, ownership and persistence policies belong to the namespace adapter. */
export interface DeviceCommands {
    send<T extends object>(serial: string, type: MessageType<T>, message: T): Promise<void>
    run<T extends object>(serial: string, responseChannel: string, type: MessageType<T>, message: T, options?: DeviceCommandOptions): Promise<void>
    acquire(serial: string, responseChannel: string, request: DeviceGroupRequest): Promise<void>
    release(serial: string, responseChannel: string, request: DeviceGroupRequest): Promise<void>
}

type PayloadParser<T> = (value: unknown) => T | null
const messagePayload = <T extends object>(type: MessageType<T>): PayloadParser<T> =>
    value => type.isAssignable(value) ? value : null
const noPayload = () => ({})
const parseShell = (value: unknown) => {
    if (!isRecord(value)) {return null}
    const payload = {...value, timeout: value.timeout ?? 0}
    return ShellCommandMessage.isAssignable(payload) ? payload : null
}
const parseIosMove = (value: unknown) => {
    if (!isRecord(value)) {return null}
    const payload = {...value, duration: value.duration ?? 0}
    return TouchMoveIosMessage.isAssignable(payload) ? payload : null
}
const parseInstall = (value: unknown) => {
    if (!isRecord(value) || typeof value.href !== 'string'
        || (value.launch !== undefined && typeof value.launch !== 'boolean')) {
        return null
    }
    return {href: value.href, launch: value.launch, manifest: value.manifest}
}
const parseFile = (value: unknown) => isRecord(value) && typeof value.file === 'string' ? {file: value.file} : null
const parseKill = (value: unknown) => {
    if (value === undefined) { return {} }
    return isRecord(value) && (value.force === undefined || typeof value.force === 'boolean')
        ? {force: value.force} : null
}
const parseLogcatPayload = (value: unknown) => isRecord(value) ? value : null
const optionalString = (value: unknown) => typeof value === 'string' ? value : undefined
const optionalNumber = (value: unknown) => value === undefined || value === null || value === '' ? undefined : Number(value)

/** The fields of a device.environment request, with their wire types. */
export const environmentRequest = (data: Record<string, unknown>) => _.omitBy({
    timezone: optionalString(data.timezone),
    nightMode: optionalString(data.nightMode),
    latitude: optionalNumber(data.latitude),
    longitude: optionalNumber(data.longitude),
    clearLocation: data.clearLocation === true ? true : undefined,
    appLocalePackage: optionalString(data.appLocalePackage),
    appLocales: optionalString(data.appLocales),
}, _.isUndefined)
const parseEnvironment = (value: unknown) => isRecord(value) ? environmentRequest(value) : null
const parseRecordStart = (value: unknown) => {
    if (value !== undefined && value !== null && !isRecord(value)) {return null}
    return {
        bitRate: Number(value?.bitRate) || undefined,
        maxDuration: Number(value?.maxDuration) || undefined,
    }
}
const parseGroupRequest = (value: unknown): DeviceGroupRequest | null => {
    if (value === undefined) {return {requirements: {}}}
    if (!isRecord(value) || (value.requirements !== undefined && !isRecord(value.requirements))
        || (value.timeout !== undefined && (typeof value.timeout !== 'number' || !Number.isFinite(value.timeout) || value.timeout < 0))) {
        return null
    }
    const requirements: DeviceGroupRequest['requirements'] = {}
    for (const [key, rule] of Object.entries(value.requirements ?? {})) {
        if (!isRecord(rule) || typeof rule.value !== 'string'
            || (rule.match !== 'semver' && rule.match !== 'glob' && rule.match !== 'exact')) {
            return null
        }
        Object.defineProperty(requirements, key, {value: {value: rule.value, match: rule.match}, enumerable: true})
    }
    return {requirements, timeout: value.timeout}
}

export interface DeviceCommandSocket {
    on(event: string, handler: (...args: unknown[]) => unknown): unknown
    emit(event: string, ...args: unknown[]): unknown
}

export function registerDeviceCommands(socket: DeviceCommandSocket, commands: DeviceCommands, jwt: string) {
    const listen = <T>(event: string, reply: boolean, parse: PayloadParser<T>,
        handle: (serial: string, channel: string, data: T) => unknown) => {
        socket.on(event, (...args: unknown[]) => {
            const [serial, channel] = args
            const fail = (error: string) => {
                if (reply && typeof channel === 'string') {
                    socket.emit('tx.done', channel, {source: serial, success: false, data: error})
                }
            }
            if (typeof serial !== 'string' || !serial || serial.includes('\0')
                || (reply && (typeof channel !== 'string' || !channel))) {
                fail('invalid_arguments')
                return
            }
            const payload = parse(args[reply ? 2 : 1])
            if (payload === null) {
                fail('invalid_arguments')
                return
            }
            try {
                return Promise.resolve(handle(serial, reply && typeof channel === 'string' ? channel : '', payload))
                    .catch(() => fail('fail'))
            }
            catch {
                fail('invalid_arguments')
            }
        })
    }
    const onFire = <T>(event: string, parse: PayloadParser<T>, handler: (serial: string, data: T) => unknown) =>
        listen(event, false, parse, (serial, _channel, data) => handler(serial, data))
    const onTx = <T>(event: string, parse: PayloadParser<T>, handler: (serial: string, channel: string, data: T) => unknown) =>
        listen(event, true, parse, handler)
    const {send: sendOwned, run: runTx} = commands
    const createKeyHandler = (type: MessageType<{key: string}>) => (serial: string, data: {key: string}) => {
        sendOwned(serial, type, {key: data.key}).catch(() => {})
    }
    // Touch / input events (fire-and-forget to the owned device).
    onFire('input.touchDown', messagePayload(TouchDownMessage), (serial, data) => {
        sendOwned(serial, TouchDownMessage, {
            seq: data.seq, contact: data.contact, x: data.x, y: data.y, pressure: data.pressure
        }).catch(() => {})
    })
    onFire('input.touchMove', messagePayload(TouchMoveMessage), (serial, data) => {
        sendOwned(serial, TouchMoveMessage, {
            seq: data.seq, contact: data.contact, x: data.x, y: data.y, pressure: data.pressure
        }).catch(() => {})
    })
    onFire('input.touchMoveIos', parseIosMove, (serial, data) => {
        sendOwned(serial, TouchMoveIosMessage, {
            toX: data.toX, toY: data.toY, fromX: data.fromX, fromY: data.fromY, duration: data.duration || 0
        }).catch(() => {})
    })
    onFire('tapDeviceTreeElement', messagePayload(TapDeviceTreeElement), (serial, data) => {
        sendOwned(serial, TapDeviceTreeElement, {label: data.label}).catch(() => {})
    })
    onFire('input.touchUp', messagePayload(TouchUpMessage), (serial, data) => {
        sendOwned(serial, TouchUpMessage, {seq: data.seq, contact: data.contact}).catch(() => {})
    })
    onFire('input.touchCommit', messagePayload(TouchCommitMessage), (serial, data) => {
        sendOwned(serial, TouchCommitMessage, {seq: data.seq}).catch(() => {})
    })
    onFire('input.touchReset', messagePayload(TouchResetMessage), (serial, data) => {
        sendOwned(serial, TouchResetMessage, {seq: data.seq}).catch(() => {})
    })
    onFire('input.gestureStart', messagePayload(GestureStartMessage), (serial, data) => {
        sendOwned(serial, GestureStartMessage, {seq: data.seq}).catch(() => {})
    })
    onFire('input.gestureStop', messagePayload(GestureStopMessage), (serial, data) => {
        sendOwned(serial, GestureStopMessage, {seq: data.seq}).catch(() => {})
    })

    onFire('input.keyDown', messagePayload(KeyDownMessage), createKeyHandler(KeyDownMessage))
    onFire('input.keyUp', messagePayload(KeyUpMessage), createKeyHandler(KeyUpMessage))
    onFire('input.keyPress', messagePayload(KeyPressMessage), createKeyHandler(KeyPressMessage))

    onFire('input.type', messagePayload(TypeMessage), (serial, data) => {
        sendOwned(serial, TypeMessage, {text: data.text}).catch(() => {})
    })
    onFire('display.rotate', messagePayload(RotateMessage), (serial, data) => {
        sendOwned(serial, RotateMessage, {rotation: data.rotation}).catch(() => {})
    })
    onFire('quality.change', messagePayload(ChangeQualityMessage), (serial, data) => {
        sendOwned(serial, ChangeQualityMessage, {quality: data.quality}).catch(() => {})
    })

    // Transactions. Each takes (serial, responseChannel, [data]).
    onTx('device.environment', parseEnvironment, (serial, rc, data) =>
        runTx(serial, rc, DeviceEnvironmentMessage, data))
    onTx('screen.record.start', parseRecordStart, (serial, rc, data) =>
        runTx(serial, rc, ScreenRecordStartMessage, data))
    // Uploading the segments takes a while: up to 40 of them for a two-hour recording
    onTx('screen.record.stop', noPayload, (serial, rc) =>
        runTx(serial, rc, ScreenRecordStopMessage, {jwt}, {timeout: 10 * 60 * 1000}))
    onTx('airplane.set', messagePayload(AirplaneSetMessage), (serial, rc, data) =>
        runTx(serial, rc, AirplaneSetMessage, {enabled: data.enabled}))
    onTx('clipboard.paste', messagePayload(PasteMessage), (serial, rc, data) =>
        runTx(serial, rc, PasteMessage, {text: data.text}))
    onTx('clipboard.copy', noPayload, (serial, rc) =>
        runTx(serial, rc, CopyMessage, {}))
    onTx('clipboard.copyIos', noPayload, (serial, rc) =>
        runTx(serial, rc, CopyMessage, {}))
    onTx('device.identify', noPayload, (serial, rc) =>
        runTx(serial, rc, PhysicalIdentifyMessage, {}, {requireOwned: false}))
    onTx('device.reboot', noPayload, (serial, rc) =>
        runTx(serial, rc, RebootMessage, {}))
    onTx('device.rebootIos', noPayload, (serial, rc) =>
        runTx(serial, rc, RebootMessage, {}))
    onTx('sd.status', noPayload, (serial, rc) =>
        runTx(serial, rc, SdStatusMessage, {}))
    onTx('ringer.set', messagePayload(RingerSetMessage), (serial, rc, data) =>
        runTx(serial, rc, RingerSetMessage, {mode: data.mode}))
    onTx('ringer.get', noPayload, (serial, rc) =>
        runTx(serial, rc, RingerGetMessage, {}))
    onTx('wifi.set', messagePayload(WifiSetEnabledMessage), (serial, rc, data) =>
        runTx(serial, rc, WifiSetEnabledMessage, {enabled: data.enabled}))
    onTx('wifi.get', noPayload, (serial, rc) =>
        runTx(serial, rc, WifiGetStatusMessage, {}))
    onTx('bluetooth.set', messagePayload(BluetoothSetEnabledMessage), (serial, rc, data) =>
        runTx(serial, rc, BluetoothSetEnabledMessage, {enabled: data.enabled}))
    onTx('bluetooth.get', noPayload, (serial, rc) =>
        runTx(serial, rc, BluetoothGetStatusMessage, {}))
    onTx('bluetooth.cleanBonds', noPayload, (serial, rc) =>
        runTx(serial, rc, BluetoothCleanBondedMessage, {}))

    onTx('group.invite', parseGroupRequest, commands.acquire)
    onTx('group.kick', parseGroupRequest, commands.release)

    onTx('getTreeElementsIos', noPayload, (serial, rc) =>
        runTx(serial, rc, GetIosTreeElements, {}))

    onTx('shell.command', parseShell, (serial, rc, data) =>
        runTx(serial, rc, ShellCommandMessage, {command: data.command, timeout: data.timeout}))

    onFire('shell.keepalive', messagePayload(ShellKeepAliveMessage), (serial, data) => {
        sendOwned(serial, ShellKeepAliveMessage, {timeout: data.timeout}).catch(() => {})
    })

    onTx('device.install', parseInstall, (serial, rc, data) =>
        runTx(serial, rc, InstallMessage, {
            href: data.href,
            launch: data.launch === true,
            isApi: false,
            manifest: JSON.stringify(data.manifest),
            installFlags: ['-r'],
            jwt
        }))
    onTx('device.installIos', parseInstall, (serial, rc, data) =>
        runTx(serial, rc, InstallMessage, {
            href: data.href,
            launch: data.launch === true,
            isApi: false,
            manifest: JSON.stringify(data.manifest),
            installFlags: [],
            jwt
        }))
    onTx('device.uninstall', messagePayload(UninstallMessage), (serial, rc, data) =>
        runTx(serial, rc, UninstallMessage, {packageName: data.packageName}))
    onTx('device.uninstallIos', messagePayload(UninstallIosMessage), (serial, rc, data) =>
        runTx(serial, rc, UninstallIosMessage, {packageName: data.packageName}))
    onTx('device.launchApp', messagePayload(LaunchDeviceApp), (serial, rc, data) =>
        runTx(serial, rc, LaunchDeviceApp, {pkg: data.pkg}))

    onFire('device.unlockDevice', noPayload, (serial) => {
        sendOwned(serial, UnlockDeviceMessage, {}).catch(() => {})
    })

    const getApps = (serial: string, rc: string) =>
        runTx(serial, rc, GetInstalledApplications, {})
    // Preserve the original debounce on the app list fetch.
    onTx('device.getApps', noPayload, _.debounce(getApps, 500))

    onTx('app.kill', parseKill, (serial, rc, data) =>
        runTx(serial, rc, data?.force ? KillDeviceApp : TerminateDeviceApp, {}))
    onTx('app.getAssetList', noPayload, (serial, rc) =>
        runTx(serial, rc, GetAppAssetsList, {}))
    onTx('app.getAsset', messagePayload(GetAppAsset), (serial, rc, data) =>
        runTx(serial, rc, GetAppAsset, {url: data.url}))
    onTx('app.getAppHTML', noPayload, (serial, rc) =>
        runTx(serial, rc, GetAppHTML, {}))
    onTx('app.getInspectServerUrl', noPayload, (serial, rc) =>
        runTx(serial, rc, GetAppInspectServerUrl, {}))

    const startLogcat = (serial: string, rc: string, data: unknown) => {
        const filters = parseLogcatFilters(isRecord(data) ? data.filters : undefined)
        if (!filters) {
            socket.emit('tx.done', rc, {
                source: serial,
                success: false,
                data: 'invalid_logcat_filters'
            })
            return
        }
        return runTx(serial, rc, LogcatStartMessage, {filters})
    }
    onTx('logcat.start', parseLogcatPayload, startLogcat)
    onTx('logcat.startIos', parseLogcatPayload, startLogcat)
    onTx('logcat.stop', noPayload, (serial, rc) =>
        runTx(serial, rc, LogcatStopMessage, {}))
    onTx('logcat.stopIos', noPayload, (serial, rc) =>
        runTx(serial, rc, LogcatStopMessage, {}))

    onTx('connect.start', noPayload, (serial, rc) =>
        runTx(serial, rc, ConnectStartMessage, {}))
    onTx('connect.startIos', noPayload, (serial, rc) =>
        runTx(serial, rc, ConnectStartMessage, {}))
    onTx('connect.stop', noPayload, (serial, rc) =>
        runTx(serial, rc, ConnectStopMessage, {}))

    onTx('browser.open', messagePayload(BrowserOpenMessage), (serial, rc, data) =>
        runTx(serial, rc, BrowserOpenMessage, {url: data.url, browser: data.browser}))
    onTx('browser.openIos', messagePayload(BrowserOpenMessage), (serial, rc, data) =>
        runTx(serial, rc, BrowserOpenMessage, {url: data.url, browser: data.browser}))
    onTx('browser.clear', messagePayload(BrowserClearMessage), (serial, rc, data) =>
        runTx(serial, rc, BrowserClearMessage, {browser: data.browser}))


    onFire('settings.open', noPayload, (serial) => {
        sendOwned(serial, DashboardOpenMessage, {}).catch(() => {})
    })

    // The worker uploads the screenshot to storage with the user's JWT
    onTx('screen.capture', noPayload, (serial, rc) =>
        runTx(serial, rc, ScreenCaptureMessage, {jwt}))
    onTx('screen.captureIos', noPayload, (serial, rc) =>
        runTx(serial, rc, ScreenCaptureMessage, {jwt}))

    onTx('fs.retrieve', parseFile, (serial, rc, data) =>
        runTx(serial, rc, FileSystemGetMessage, {file: data.file, jwt}))
    onTx('fs.list', messagePayload(FileSystemListMessage), (serial, rc, data) =>
        runTx(serial, rc, FileSystemListMessage, {dir: data.dir}))
    onTx('fs.listIos', messagePayload(FileSystemListMessage), (serial, rc, data) =>
        runTx(serial, rc, FileSystemListMessage, {dir: data.dir}))
    onTx('fs.retrieveIos', parseFile, (serial, rc, data) =>
        runTx(serial, rc, FileSystemGetMessage, {file: data.file, jwt}))

}
