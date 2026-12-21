import util from 'util'
import syrup from '@devicefarmer/stf-syrup'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import devutil from '../../../util/devutil.js'
import keyutil from '../../../util/keyutil.js'
import * as streamutil from '../../../util/streamutil.js'
import logger from '../../../util/logger.js'
import * as ms from '../../../wire/messagestream.js'
import lifecycle from '../../../util/lifecycle.js'
import adb from '../support/adb.js'
import router from '../../base-device/support/router.js'
import transport from '../../base-device/support/transport.js'
import sdk from '../support/sdk.js'
import service from '../resources/service.js'
import {
    AirplaneModeEvent,
    BatteryEvent,
    BrowserPackageEvent,
    ClipboardType,
    ConnectivityEvent,
    DoAddAccountMenuRequest,
    DoAddAccountMenuResponse,
    DoCleanBluetoothBondedDevicesRequest,
    DoCleanBluetoothBondedDevicesResponse,
    DoIdentifyRequest,
    DoIdentifyResponse,
    DoRemoveAccountRequest,
    DoRemoveAccountResponse,
    DoWakeRequest,
    Envelope,
    GetAccountsRequest,
    GetAccountsResponse,
    GetBluetoothStatusRequest,
    GetBluetoothStatusResponse,
    GetBrowsersRequest,
    GetBrowsersResponse,
    GetClipboardRequest,
    GetClipboardResponse,
    GetDisplayRequest,
    GetDisplayResponse,
    GetPropertiesRequest,
    GetPropertiesResponse,
    GetRingerModeRequest,
    GetRingerModeResponse,
    GetSdStatusRequest,
    GetSdStatusResponse,
    GetServicesAvailabilityRequest,
    GetServicesAvailabilityResponse,
    GetVersionRequest,
    GetVersionResponse,
    GetWifiStatusRequest,
    GetWifiStatusResponse,
    KeyEvent,
    KeyEventRequest,
    PhoneStateEvent,
    RingerMode,
    RotationEvent,
    SetBluetoothEnabledRequest,
    SetBluetoothEnabledResponse,
    SetClipboardRequest,
    SetClipboardResponse,
    SetKeyguardStateRequest,
    SetKeyguardStateResponse,
    SetMasterMuteRequest,
    SetMasterMuteResponse,
    SetRingerModeRequest,
    SetRingerModeResponse,
    SetRotationRequest,
    SetWakeLockRequest,
    SetWakeLockResponse,
    SetWifiEnabledRequest,
    SetWifiEnabledResponse,
    MessageType as STFMessage,
} from '../resources/stfservice/wire.js'
import type {MessageType as ProtoType, PartialMessage} from '@protobuf-ts/runtime'
import {Duplex} from 'node:stream'
import EventEmitter from 'events'
import {GRPC_WAIT_TIMEOUT} from '../../../util/apiutil.js'
import {
    PhysicalIdentifyMessage,
    KeyDownMessage,
    KeyUpMessage,
    KeyPressMessage,
    TypeMessage,
    RotateMessage,
    UnlockDeviceMessage
} from "../../../wire/wire.js";

interface Service {
    socket: Duplex | null
    writer: ms.DelimitingStream | null
    reader?: ms.DelimitedStream | null
    sock: string
}

// A request to STFService, as its wire bytes
const encode = <T extends object>(type: ProtoType<T>, message: PartialMessage<T>): Uint8Array =>
    type.toBinary(type.create(message))

class Deferred<T = any> {
    promise: Promise<T>
    resolve!: (value: T | PromiseLike<T>) => void
    reject!: (reason?: any) => void

    timeout = setTimeout(
        this.reject || (() => {}),
        GRPC_WAIT_TIMEOUT,
        new Error('Timeout')
    )

    constructor() {
        this.promise = new Promise<T>((resolve, reject) => {
            this.resolve = resolve
            this.reject = reject
        }).then((result) => {
            clearTimeout(this.timeout)
            return result
        })
    }
}

class MessageResolver {
    resolvers: Record<number, Deferred> = {}

    await = (id: number, resolver: Deferred) => {
        this.resolvers[id] = resolver
        return resolver.promise
    }

    resolve = (id: number, value: any) => {
        if (!this.resolvers[id]) {
            return
        }

        const {resolve, promise} = this.resolvers[id]
        resolve(value)
        delete this.resolvers[id]
        return promise
    }
}

export default syrup.serial()
    .dependency(adb)
    .dependency(router)
    .dependency(transport)
    .dependency(sdk)
    .dependency(service)
    .dependency(devutil)
    .define(async(options, adb, router, transport, sdk, apk, devutil) => {
        const log = logger.createLogger('device:plugins:service')
        const messageResolver = new MessageResolver()
        const agent: Service = {
            socket: null,
            writer: null,
            sock: 'localabstract:stfagent'
        }

        const service: Service = {
            socket: null,
            writer: null,
            reader: null,
            sock: 'localabstract:stfservice'
        }

        const stopAgent = () =>
            devutil.killProcsByComm('stf.agent', 'stf.agent')

        // Runs an `am` command and returns the error line it printed, if any
        const runAm = async(command: string): Promise<string | null> => {
            const out: Duplex = await adb.getDevice(options.serial).shell(command)
            try {
                return await streamutil.findLine(out, /^Error/)
            }
            catch (err: any) {
                if (err instanceof streamutil.NoSuchLineError) { // success
                    return null
                }
                throw err
            }
            finally {
                out.end()
            }
        }

        const callService = async(intent: string) => {
            const startServiceCmd = sdk.level < 26 ?
                'startservice' :
                'start-foreground-service'

            log.info('using \'%s\' command for API %s', startServiceCmd, sdk.level)

            const withUser = util.format('am %s --user 0 %s', startServiceCmd, intent)
            let error = await runAm(withUser)

            // The screen may take a moment to wake up (see openService): one more try
            if (error?.includes('Not found')) {
                log.warn('Service not started ("%s"), retrying', error)
                await new Promise(r => setTimeout(r, 1000))
                error = await runAm(withUser)
            }

            if (!error) {
                return true
            }

            if (!error.includes('--user')) {
                throw new Error(util.format('[first attempt] Service had an error: "%s"', error))
            }

            const command = util.format('am %s %s', startServiceCmd, intent)
            log.info('Stating service with command ' + command)

            error = await runAm(command)
            if (error) {
                throw new Error(util.format('[second attempt] Service had an error: "%s"', error))
            }
            return true
        }

        const handleEnvelope = (data: Buffer<ArrayBuffer>) => {
            const envelope = Envelope.fromBinary(data)
            if (envelope.id) {
                messageResolver.resolve(envelope.id, envelope.message)
                return
            }

            let message
            switch (envelope.type) {
            case STFMessage.EVENT_AIRPLANE_MODE:
                message = AirplaneModeEvent.fromBinary(envelope.message) as any
                transport.send([
                    wireutil.global,
                    wireutil.envelope(new wire.AirplaneModeEvent(options.serial, message.enabled))
                ])
                plugin.emit('airplaneModeChange', message)
                break
            case STFMessage.EVENT_BATTERY:
                message = BatteryEvent.fromBinary(envelope.message)
                transport.send([
                    wireutil.global,
                    wireutil.envelope(new wire.BatteryEvent(options.serial, message.status, message.health, message.source, message.level, message.scale, message.temp, message.voltage))
                ])
                plugin.emit('batteryChange', message)
                break
            case STFMessage.EVENT_BROWSER_PACKAGE:
                message = BrowserPackageEvent.fromBinary(envelope.message)
                plugin.emit('browserPackageChange', message)
                break
            case STFMessage.EVENT_CONNECTIVITY:
                message = ConnectivityEvent.fromBinary(envelope.message)
                transport.send([
                    wireutil.global,
                    wireutil.envelope(new wire.ConnectivityEvent(options.serial, message.connected, message.type, message.subtype, message.failover, message.roaming))
                ])
                plugin.emit('connectivityChange', message)
                break
            case STFMessage.EVENT_PHONE_STATE:
                message = PhoneStateEvent.fromBinary(envelope.message)
                transport.send([
                    wireutil.global,
                    wireutil.envelope(new wire.PhoneStateEvent(options.serial, message.state, message.manual, message.operator))
                ])
                plugin.emit('phoneStateChange', message)
                break
            case STFMessage.EVENT_ROTATION:
                message = RotationEvent.fromBinary(envelope.message)
                transport.send([
                    wireutil.global,
                    wireutil.envelope(new wire.RotationEvent(options.serial, message.rotation))
                ])
                plugin.emit('rotationChange', message)
                break
            }
        }

        const runAgentCommand = (type: STFMessage, message: Uint8Array) =>
            agent.writer?.write(Buffer.from(Envelope.toBinary({type, message})))

        const runServiceCommand = (type: STFMessage, message: Uint8Array): Promise<Uint8Array> => {
            const resolver = new Deferred<Uint8Array>()
            const id = Math.floor(Math.random() * 0xFFFFFF)

            service.writer?.write(Buffer.from(Envelope.toBinary({id, type, message})))

            return messageResolver.await(id, resolver)
        }

        const keyEvent = (data: PartialMessage<KeyEventRequest>) =>
            runAgentCommand(STFMessage.DO_KEYEVENT, encode(KeyEventRequest, data))

        const plugin = new class extends EventEmitter {
            type = (text: string) =>
                devutil.executeShellCommand("am broadcast -a ADB_INPUT_TEXT --es msg '" + text + "'")

            paste = async(text: string) => {
                await this.setClipboard(text)

                // Give it a little bit of time to settle.
                await new Promise(r => setTimeout(r, 500))
                keyEvent({
                    event: KeyEvent.PRESS, // @ts-ignore
                    keyCode: adb.Keycode.KEYCODE_V,
                    ctrlKey: true
                })
            }

            copy = () => this.getClipboard()

            getDisplay = (id: number) =>
                runServiceCommand(STFMessage.GET_DISPLAY, encode(GetDisplayRequest, {id}))
                    .then((data) => {
                        const response = GetDisplayResponse.fromBinary(data)
                        if (response.success) {
                            // STFService fills every field on success; the defaults only satisfy the types
                            const {width = 0, height = 0, xdpi = 0, ydpi = 0} = response
                            return {
                                id: id,
                                width,
                                height,
                                xdpi,
                                ydpi,
                                fps: response.fps ?? 0,
                                density: response.density ?? 0,
                                rotation: response.rotation ?? 0,
                                secure: response.secure ?? false,
                                size: Math.sqrt(Math.pow(width / xdpi, 2) + Math.pow(height / ydpi, 2))
                            }
                        }
                        throw new Error('Unable to retrieve display information')
                    })

            wake = () =>
                runAgentCommand(STFMessage.DO_WAKE, encode(DoWakeRequest, {}))

            rotate = (rotation: number) =>
                runAgentCommand(STFMessage.SET_ROTATION, encode(SetRotationRequest, {rotation, lock: true}))

            freezeRotation = (rotation: number) =>
                runAgentCommand(STFMessage.SET_ROTATION, encode(SetRotationRequest, {rotation, lock: true}))

            thawRotation = () =>
                runAgentCommand(STFMessage.SET_ROTATION, encode(SetRotationRequest, {rotation: 0, lock: false}))

            version = () =>
                runServiceCommand(STFMessage.GET_VERSION, encode(GetVersionRequest, {}))
                    .then((data) => {
                        const response = GetVersionResponse.fromBinary(data)
                        if (response.success) {
                            return response.version
                        }
                        throw new Error('Unable to retrieve version')
                    })

            unlock = () =>
                runServiceCommand(STFMessage.SET_KEYGUARD_STATE, encode(SetKeyguardStateRequest, {enabled: false}))
                    .then((data) => {
                        const response = SetKeyguardStateResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to unlock device')
                        }
                    })

            lock = () =>
                runServiceCommand(STFMessage.SET_KEYGUARD_STATE, encode(SetKeyguardStateRequest, {enabled: true}))
                    .then((data) => {
                        const response = SetKeyguardStateResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to lock device')
                        }
                    })

            acquireWakeLock = () =>
                runServiceCommand(STFMessage.SET_WAKE_LOCK, encode(SetWakeLockRequest, {enabled: true}))
                    .then((data) => {
                        const response = SetWakeLockResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to acquire WakeLock')
                        }
                    })

            releaseWakeLock = () =>
                runServiceCommand(STFMessage.SET_WAKE_LOCK, encode(SetWakeLockRequest, {enabled: false}))
                    .then((data) => {
                        const response = SetWakeLockResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to release WakeLock')
                        }
                    })

            identity = async() => {
                log.info('Calling Do Identify gRPC')
                const data = await runServiceCommand(STFMessage.DO_IDENTIFY, encode(DoIdentifyRequest, {serial: options.serial}))
                const response = DoIdentifyResponse.fromBinary(data)
                if (!response.success) {
                    throw new Error('Unable to identify device')
                }
            }

            setClipboard = (text: string) =>
                runServiceCommand(STFMessage.SET_CLIPBOARD, encode(SetClipboardRequest, {type: ClipboardType.TEXT, text}))
                    .then((data) => {
                        const response = SetClipboardResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to set clipboard')
                        }
                    })

            getClipboard = () =>
                runServiceCommand(STFMessage.GET_CLIPBOARD, encode(GetClipboardRequest, {type: ClipboardType.TEXT}))
                    .then((data) => {
                        const response = GetClipboardResponse.fromBinary(data)
                        if (response.success && response.type === ClipboardType.TEXT) {
                            return response.text
                        }
                        throw new Error('Unable to get clipboard')
                    })

            getBrowsers = () =>
                runServiceCommand(STFMessage.GET_BROWSERS, encode(GetBrowsersRequest, {}))
                    .then((data) => {
                        const response = GetBrowsersResponse.fromBinary(data)
                        if (response.success) {
                            const {success: _success, ...browsers} = response
                            return browsers
                        }
                        throw new Error('Unable to get browser list')
                    })

            getMobileServices = () =>
                runServiceCommand(STFMessage.GET_SERVICES, encode(GetServicesAvailabilityRequest, {}))
                    .then((data) => {
                        const response = GetServicesAvailabilityResponse.fromBinary(data)
                        if (response.success) {
                            const {success: _success, ...services} = response
                            return services
                        }
                        throw new Error('Unable to get mobile services')
                    })

            getProperties = (properties: any) =>
                runServiceCommand(STFMessage.GET_PROPERTIES, encode(GetPropertiesRequest, {properties}))
                    .then(async(data) => {
                        const response = GetPropertiesResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to get properties')
                        }

                        const rawMapped = (response.properties || []).reduce(
                            (acc: any, property: any) => {
                                acc[property.name] = property.value
                                return acc
                            },
                            {}
                        )

                        const mapped = rawMapped && typeof rawMapped === 'object'
                            ? rawMapped
                            : {}

                        if (mapped.imei) {
                            return mapped
                        }

                        const props = await adb.getDevice(options.serial).getProperties()
                        const isHighSDK = Number(props['ro.build.version.sdk']) >= 24
                        const command = isHighSDK ?
                            "service call iphonesubinfo 1 | awk -F \"'\" '{print $2}' | sed '1 d' | tr -d '.' | awk '{print}' ORS= | xargs echo imei:" :
                            'service call iphonesubinfo 1 | cut -c 52-66 | tr -d \'.[:space:]\' | xargs echo imei:'

                        try {
                            const out = await adb.getDevice(options.serial).shell(command)
                            const line = await streamutil.findLine(out, (/^imei:/))
                            const splitedLine = line.split('imei: ')
                            if (splitedLine.length > 1) {
                                mapped.imei = line.split('imei: ')[1]
                            }
                            else {
                                mapped.imei = 'secured'
                            }
                            return mapped
                        }
                        catch (err: any) {
                            log.error('Get device properties error: %s', err.message)
                            log.info('setting secured imei because of error')
                            mapped.imei = 'secured'
                            return mapped
                        }
                    })

            getAccounts = (data: any) =>
                runServiceCommand(STFMessage.GET_ACCOUNTS, encode(GetAccountsRequest, {type: data.type}))
                    .then((data) => {
                        const response = GetAccountsResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('No accounts returned')
                        }
                        return response.accounts
                    })

            removeAccount = async(data: any) => {
                const cmdData = await runServiceCommand(STFMessage.DO_REMOVE_ACCOUNT, encode(DoRemoveAccountRequest, {
                    type: data.type,
                    account: data.account
                }))

                const response = DoRemoveAccountResponse.fromBinary(cmdData)
                if (!response.success) {
                    throw new Error('Unable to remove account')
                }
                return true
            }

            addAccountMenu = () =>
                runServiceCommand(STFMessage.DO_ADD_ACCOUNT_MENU, encode(DoAddAccountMenuRequest, {}))
                    .then((data) => {
                        const response = DoAddAccountMenuResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to show add account menu')
                        }
                        return true
                    })

            cleanupBondedBluetoothDevices = () =>
                runServiceCommand(STFMessage.DO_CLEAN_BLUETOOTH_BONDED_DEVICES, encode(DoCleanBluetoothBondedDevicesRequest, {}))
                    .then((data) => {
                        const response = DoCleanBluetoothBondedDevicesResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to clean bluetooth bonded devices')
                        }
                        return true
                    })

            setRingerMode = (mode: number) =>
                runServiceCommand(STFMessage.SET_RINGER_MODE, encode(SetRingerModeRequest, {mode}))
                    .then((data) => {
                        const response = SetRingerModeResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to set ringer mode')
                        }
                    })

            getRingerMode = () =>
                runServiceCommand(STFMessage.GET_RINGER_MODE, encode(GetRingerModeRequest, {}))
                    .then((data) => {
                        const response = GetRingerModeResponse.fromBinary(data)

                        // Reflection to decode enums to their string values, otherwise
                        // we only get an integer
                        const ringerMode = RingerMode[response.mode]

                        if (!response.success) {
                            throw new Error('Unable to get ringer mode')
                        }

                        return ringerMode
                    })

            setWifiEnabled = (enabled: boolean) =>
                runServiceCommand(STFMessage.SET_WIFI_ENABLED, encode(SetWifiEnabledRequest, {enabled}))
                    .then((data) => {
                        const response = SetWifiEnabledResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to set Wifi')
                        }
                    })

            getWifiStatus = () =>
                runServiceCommand(STFMessage.GET_WIFI_STATUS, encode(GetWifiStatusRequest, {}))
                    .then((data) => {
                        const response = GetWifiStatusResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to get Wifi status')
                        }
                        return response.status
                    })

            sendCommand = function(command: string) {
                log.info('Executing shell command ' + command + ' on ' + options.serial)
                devutil.executeShellCommand(command)
            }

            setBluetoothEnabled = (enabled: boolean) =>
                runServiceCommand(STFMessage.SET_BLUETOOTH_ENABLED, encode(SetBluetoothEnabledRequest, {enabled}))
                    .then((data) => {
                        const response = SetBluetoothEnabledResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to set Bluetooth')
                        }
                    })

            cleanBluetoothBonds = () =>
                runServiceCommand(STFMessage.DO_CLEAN_BLUETOOTH_BONDED_DEVICES, encode(DoCleanBluetoothBondedDevicesRequest, {}))
                    .then((data) => {
                        const response = DoCleanBluetoothBondedDevicesResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to clean Bluetooth bonded devices')
                        }
                    })

            getBluetoothStatus = () =>
                runServiceCommand(STFMessage.GET_BLUETOOTH_STATUS, encode(GetBluetoothStatusRequest, {}))
                    .then((data) => {
                        const response = GetBluetoothStatusResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to get Bluetooth status')
                        }
                        return response.status
                    })

            getSdStatus = () =>
                runServiceCommand(STFMessage.GET_SD_STATUS, encode(GetSdStatusRequest, {}))
                    .then((data) => {
                        const response = GetSdStatusResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to get SD card status')
                        }
                        return response.mounted
                    })

            pressKey = (key: string) => {
                keyEvent({event: KeyEvent.PRESS, keyCode: keyutil.namedKey(key)})
                return true
            }

            setMasterMute = (enabled: boolean) =>
                runServiceCommand(STFMessage.SET_MASTER_MUTE, encode(SetMasterMuteRequest, {enabled}))
                    .then((data) => {
                        const response = SetMasterMuteResponse.fromBinary(data)
                        if (!response.success) {
                            throw new Error('Unable to set master mute')
                        }
                    })

            unlockDevice = async() => {
                await devutil.executeShellCommand('input text ' + options.deviceCode)
                await devutil.executeShellCommand('input keyevent 66')
            }
        }()

        const waitForAgentDeath = (conn: Duplex, ms = 3000) => new Promise<void>(resolve => {
            let timeout = setTimeout(resolve, ms)
            conn.once('end', async() => {
                clearTimeout(timeout)
                const startTime = Date.now()
                log.important('Agent connection ended, attempting to relaunch')
                try {
                    await openAgent()
                    log.important('Agent relaunched in %sms', Date.now() - startTime)
                    resolve()
                }
                catch (err: any) {
                    log.fatal('Agent connection could not be relaunched: %s', err.message)
                    lifecycle.fatal()
                }
            })

            conn.on('error', (err: any) => {
                log.fatal('Agent connection had an error: %s', err.message)
                lifecycle.fatal()
            })
        })

        const openAgent = async() => {
            log.info('Launching agent')

            await stopAgent()
            await devutil.ensureUnusedLocalSocket(agent.sock)

            // @ts-ignore
            const out = await adb.getDevice(options.serial).shell(util.format("CLASSPATH='%s' exec app_process /system/bin '%s'", apk.path, apk.main))
            streamutil.talk(log, 'Agent says: "%s"', out)

            agent.socket = await devutil.waitForLocalSocket(agent.sock)

            agent.writer = new ms.DelimitingStream()
            agent.writer.pipe(agent.socket!)

            return waitForAgentDeath(agent.socket!)
        }

        const onServiceDeath = async() => {
            try {
                const startTime = Date.now()
                log.important('Service connection ended, attempting to relaunch')
                await openAgent() // restart agent
                await openService()
                log.important('Service relaunched in %sms', Date.now() - startTime)
            }
            catch (err: any) {
                log.fatal('[prepareForServiceDeath] Service connection could not be relaunched: %s', err?.message)
                lifecycle.fatal()
            }
        }

        // The APK should be up to date at this point. If it was reinstalled, the
        // service should have been automatically stopped while it was happening.
        // So, we should be good to go.
        const openService = async() => {
            log.info('Launching service')

            await openAgent()
            // Some devices (e.g. Huawei) refuse to start the service while the screen
            // is off. The device turns it off again once fully operational.
            await devutil.executeShellCommand('input keyevent 224') // KEYCODE_WAKEUP
            await callService(util.format("-a '%s' -n '%s'", apk.startIntent.action, apk.startIntent.component))

            service.socket = await devutil.waitForLocalSocket(service.sock)

            service.reader = service.socket!.pipe(new ms.DelimitedStream())
            service.reader.on('data', data => handleEnvelope(data))

            service.writer = new ms.DelimitingStream()
            service.writer.pipe(service.socket!)

            service.socket!.once('end', () => onServiceDeath())

            service.socket!.on('error', () => onServiceDeath())
        }

        await openService()

        router
            .on(PhysicalIdentifyMessage, (channel) => {
                plugin.identity()
                transport.send([
                    channel,
                    wireutil.reply(options.serial).okay()
                ])
            })
            .on(KeyDownMessage, (channel, message) => {
                try {
                    keyEvent({
                        event: KeyEvent.DOWN,
                        keyCode: keyutil.namedKey(message.key)
                    })
                }
                catch (e: any) {
                    log.warn(e.message)
                }
            })
            .on(KeyUpMessage, (channel, message) => {
                try {
                    keyEvent({
                        event: KeyEvent.UP,
                        keyCode: keyutil.namedKey(message.key)
                    })
                }
                catch (e: any) {
                    log.warn(e.message)
                }
            })
            .on(KeyPressMessage, (channel, message) => {
                try {
                    keyEvent({
                        event: KeyEvent.PRESS,
                        keyCode: keyutil.namedKey(message.key)
                    })
                }
                catch (e: any) {
                    log.warn(e.message)
                }
            })
            .on(TypeMessage, (channel, message) =>
                plugin.type(message.text)
            )
            .on(RotateMessage, (channel, message) =>
                plugin.rotate(message.rotation)
            )
            .on(UnlockDeviceMessage, (channel, message) =>
                plugin.unlockDevice()
            )
        return plugin
    })
