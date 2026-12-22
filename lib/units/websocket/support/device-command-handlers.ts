import _ from 'lodash'
import type {Socket} from 'socket.io'
import type {MessageType} from '@protobuf-ts/runtime'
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
    PasteMessage,
    CopyMessage,
    PhysicalIdentifyMessage,
    RebootMessage,
    AccountCheckMessage,
    AccountRemoveMessage,
    AccountAddMenuMessage,
    AccountAddMessage,
    AccountGetMessage,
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
    StoreOpenMessage,
    FileSystemGetMessage,
    ScreenCaptureMessage,
    FileSystemListMessage
} from '../../../wire/wire.js'
import {parseLogcatFilters} from './logcatFilters.js'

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

const optionalString = (value: unknown) => typeof value === 'string' ? value : undefined
const optionalNumber = (value: unknown) => value === undefined || value === null || value === '' ? undefined : Number(value)

/** The fields of a device.environment request, with their wire types. */
export const environmentRequest = (data: any) => _.omitBy({
    timezone: optionalString(data.timezone),
    nightMode: optionalString(data.nightMode),
    latitude: optionalNumber(data.latitude),
    longitude: optionalNumber(data.longitude),
    clearLocation: data.clearLocation === true ? true : undefined,
    appLocalePackage: optionalString(data.appLocalePackage),
    appLocales: optionalString(data.appLocales),
}, _.isUndefined)

export function registerDeviceCommands(socket: Socket, commands: DeviceCommands, jwt: string) {
    const fireAndForget = new Set([
        'input.touchDown', 'input.touchMove', 'input.touchMoveIos', 'tapDeviceTreeElement',
        'input.touchUp', 'input.touchCommit', 'input.touchReset', 'input.gestureStart', 'input.gestureStop',
        'input.keyDown', 'input.keyUp', 'input.keyPress', 'input.type', 'display.rotate', 'quality.change',
        'shell.keepalive', 'device.unlockDevice', 'settings.open'
    ])
    const on = (event: string, handler: (...args: any[]) => any) => socket.on(event, (...args: any[]) => {
        const reply = !fireAndForget.has(event)
        const fail = (error: string) => {
            if (reply && typeof args[1] === 'string') {
                socket.emit('tx.done', args[1], {source: args[0], success: false, data: error})
            }
        }
        const baseArgs = reply ? 2 : 1
        if (typeof args[0] !== 'string' || !args[0] || args[0].includes('\0')
            || (reply && (typeof args[1] !== 'string' || !args[1]))
            || (handler.length > baseArgs && (!args[baseArgs] || typeof args[baseArgs] !== 'object'
                || Array.isArray(args[baseArgs])))) {
            fail('invalid_arguments')
            return
        }
        try {
            return Promise.resolve(handler(...args)).catch(() => fail('fail'))
        }
        catch {
            fail('invalid_arguments')
        }
    })
    const {send: sendOwned, run: runTx} = commands
    const createKeyHandler = (type: MessageType<{key: string}>) => (serial: string, data: any) => {
        sendOwned(serial, type, {key: data.key}).catch(() => {})
    }
    // Touch / input events (fire-and-forget to the owned device).
    on('input.touchDown', (serial: string, data: any) => {
        sendOwned(serial, TouchDownMessage, {
            seq: data.seq, contact: data.contact, x: data.x, y: data.y, pressure: data.pressure
        }).catch(() => {})
    })
    on('input.touchMove', (serial: string, data: any) => {
        sendOwned(serial, TouchMoveMessage, {
            seq: data.seq, contact: data.contact, x: data.x, y: data.y, pressure: data.pressure
        }).catch(() => {})
    })
    on('input.touchMoveIos', (serial: string, data: any) => {
        sendOwned(serial, TouchMoveIosMessage, {
            toX: data.toX, toY: data.toY, fromX: data.fromX, fromY: data.fromY, duration: data.duration || 0
        }).catch(() => {})
    })
    on('tapDeviceTreeElement', (serial: string, data: any) => {
        sendOwned(serial, TapDeviceTreeElement, {label: data.label}).catch(() => {})
    })
    on('input.touchUp', (serial: string, data: any) => {
        sendOwned(serial, TouchUpMessage, {seq: data.seq, contact: data.contact}).catch(() => {})
    })
    on('input.touchCommit', (serial: string, data: any) => {
        sendOwned(serial, TouchCommitMessage, {seq: data.seq}).catch(() => {})
    })
    on('input.touchReset', (serial: string, data: any) => {
        sendOwned(serial, TouchResetMessage, {seq: data.seq}).catch(() => {})
    })
    on('input.gestureStart', (serial: string, data: any) => {
        sendOwned(serial, GestureStartMessage, {seq: data.seq}).catch(() => {})
    })
    on('input.gestureStop', (serial: string, data: any) => {
        sendOwned(serial, GestureStopMessage, {seq: data.seq}).catch(() => {})
    })

    on('input.keyDown', createKeyHandler(KeyDownMessage))
    on('input.keyUp', createKeyHandler(KeyUpMessage))
    on('input.keyPress', createKeyHandler(KeyPressMessage))

    on('input.type', (serial: string, data: any) => {
        sendOwned(serial, TypeMessage, {text: data.text}).catch(() => {})
    })
    on('display.rotate', (serial: string, data: any) => {
        sendOwned(serial, RotateMessage, {rotation: data.rotation}).catch(() => {})
    })
    on('quality.change', (serial: string, data: any) => {
        sendOwned(serial, ChangeQualityMessage, {quality: data.quality}).catch(() => {})
    })

    // Transactions. Each takes (serial, responseChannel, [data]).
    on('device.environment', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, DeviceEnvironmentMessage, environmentRequest(data)))
    on('airplane.set', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, AirplaneSetMessage, {enabled: data.enabled}))
    on('clipboard.paste', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, PasteMessage, {text: data.text}))
    on('clipboard.copy', (serial: string, rc: string) =>
        runTx(serial, rc, CopyMessage, {}))
    on('clipboard.copyIos', (serial: string, rc: string) =>
        runTx(serial, rc, CopyMessage, {}))
    on('device.identify', (serial: string, rc: string) =>
        runTx(serial, rc, PhysicalIdentifyMessage, {}, {requireOwned: false}))
    on('device.reboot', (serial: string, rc: string) =>
        runTx(serial, rc, RebootMessage, {}))
    on('device.rebootIos', (serial: string, rc: string) =>
        runTx(serial, rc, RebootMessage, {}))
    on('account.check', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, AccountCheckMessage, {type: data.type, account: data.account}))
    on('account.remove', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, AccountRemoveMessage, {type: data.type, account: data.account}))
    on('account.addmenu', (serial: string, rc: string) =>
        runTx(serial, rc, AccountAddMenuMessage, {}))
    on('account.add', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, AccountAddMessage, {user: data.user, password: data.password}))
    on('account.get', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, AccountGetMessage, {type: data.type}))
    on('sd.status', (serial: string, rc: string) =>
        runTx(serial, rc, SdStatusMessage, {}))
    on('ringer.set', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, RingerSetMessage, {mode: data.mode}))
    on('ringer.get', (serial: string, rc: string) =>
        runTx(serial, rc, RingerGetMessage, {}))
    on('wifi.set', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, WifiSetEnabledMessage, {enabled: data.enabled}))
    on('wifi.get', (serial: string, rc: string) =>
        runTx(serial, rc, WifiGetStatusMessage, {}))
    on('bluetooth.set', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, BluetoothSetEnabledMessage, {enabled: data.enabled}))
    on('bluetooth.get', (serial: string, rc: string) =>
        runTx(serial, rc, BluetoothGetStatusMessage, {}))
    on('bluetooth.cleanBonds', (serial: string, rc: string) =>
        runTx(serial, rc, BluetoothCleanBondedMessage, {}))

    on('group.invite', commands.acquire)
    on('group.kick', commands.release)

    on('getTreeElementsIos', (serial: string, rc: string) =>
        runTx(serial, rc, GetIosTreeElements, {}))

    on('shell.command', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, ShellCommandMessage, {command: data.command, timeout: data.timeout}))

    on('shell.keepalive', (serial: string, data: any) => {
        sendOwned(serial, ShellKeepAliveMessage, {timeout: data.timeout}).catch(() => {})
    })

    on('device.install', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, InstallMessage, {
            href: data.href,
            launch: data.launch === true,
            isApi: false,
            manifest: JSON.stringify(data.manifest),
            installFlags: ['-r'],
            jwt
        }))
    on('device.installIos', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, InstallMessage, {
            href: data.href,
            launch: data.launch === true,
            isApi: false,
            manifest: JSON.stringify(data.manifest),
            installFlags: [],
            jwt
        }))
    on('device.uninstall', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, UninstallMessage, {packageName: data.packageName}))
    on('device.uninstallIos', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, UninstallIosMessage, {packageName: data.packageName}))
    on('device.launchApp', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, LaunchDeviceApp, {pkg: data.pkg}))

    on('device.unlockDevice', (serial: string) => {
        sendOwned(serial, UnlockDeviceMessage, {}).catch(() => {})
    })

    const getApps = (serial: string, rc: string) =>
        runTx(serial, rc, GetInstalledApplications, {})
    // Preserve the original debounce on the app list fetch.
    on('device.getApps', _.debounce(getApps, 500))

    on('app.kill', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, data?.force ? KillDeviceApp : TerminateDeviceApp, {}))
    on('app.getAssetList', (serial: string, rc: string) =>
        runTx(serial, rc, GetAppAssetsList, {}))
    on('app.getAsset', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, GetAppAsset, {url: data.url}))
    on('app.getAppHTML', (serial: string, rc: string) =>
        runTx(serial, rc, GetAppHTML, {}))
    on('app.getInspectServerUrl', (serial: string, rc: string) =>
        runTx(serial, rc, GetAppInspectServerUrl, {}))

    const startLogcat = (serial: string, rc: string, data: unknown) => {
        const filters = parseLogcatFilters((data as {filters?: unknown} | null)?.filters)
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
    on('logcat.start', startLogcat)
    on('logcat.startIos', startLogcat)
    on('logcat.stop', (serial: string, rc: string) =>
        runTx(serial, rc, LogcatStopMessage, {}))
    on('logcat.stopIos', (serial: string, rc: string) =>
        runTx(serial, rc, LogcatStopMessage, {}))

    on('connect.start', (serial: string, rc: string) =>
        runTx(serial, rc, ConnectStartMessage, {}))
    on('connect.startIos', (serial: string, rc: string) =>
        runTx(serial, rc, ConnectStartMessage, {}))
    on('connect.stop', (serial: string, rc: string) =>
        runTx(serial, rc, ConnectStopMessage, {}))

    on('browser.open', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, BrowserOpenMessage, {url: data.url, browser: data.browser}))
    on('browser.openIos', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, BrowserOpenMessage, {url: data.url, browser: data.browser}))
    on('browser.clear', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, BrowserClearMessage, {browser: data.browser}))

    on('store.open', (serial: string, rc: string) =>
        runTx(serial, rc, StoreOpenMessage, {}))
    on('store.openIos', (serial: string, rc: string) =>
        runTx(serial, rc, StoreOpenMessage, {}))

    on('settings.open', (serial: string) => {
        sendOwned(serial, DashboardOpenMessage, {}).catch(() => {})
    })

    // The worker uploads the screenshot to storage with the user's JWT
    on('screen.capture', (serial: string, rc: string) =>
        runTx(serial, rc, ScreenCaptureMessage, {jwt}))
    on('screen.captureIos', (serial: string, rc: string) =>
        runTx(serial, rc, ScreenCaptureMessage, {jwt}))

    on('fs.retrieve', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, FileSystemGetMessage, {file: data.file, jwt}))
    on('fs.list', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, FileSystemListMessage, {dir: data.dir}))
    on('fs.listIos', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, FileSystemListMessage, {dir: data.dir}))
    on('fs.retrieveIos', (serial: string, rc: string, data: any) =>
        runTx(serial, rc, FileSystemGetMessage, {file: data.file, jwt}))

}
