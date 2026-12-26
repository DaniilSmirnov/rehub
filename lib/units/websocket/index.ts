import {errorDetails} from '../../util/validation.js'
import {errorStack as caughtErrorStack} from '../../util/validation.js'
import {clientPayloads} from './support/client-payloads.js'
import {errorMessage, isRecord} from '../../util/validation.js'
import {broadcastContext} from './support/broadcast-context.js'
import * as wireMessages from '../../wire/wire.js'
import {MessageType as RuntimeMessageType} from '@protobuf-ts/runtime'
import {isAuthenticatedRequest} from './support/authenticated-request.js'
/**
* Copyright 2019 contains code contributed by Orange SA, authors: Denis Barbaron - Licensed under the Apache license 2.0
**/

import type { MessageType } from '@protobuf-ts/runtime'
import { Adb } from '@u4/adbkit'
import http from 'http'
import { Server } from 'socket.io'
import dbapi from '../../db/api.js'
import db from '../../db/index.js'
import AllModel from '../../db/models/all/index.js'
import UserModel from '../../db/models/user/index.js'
import { encodePublicKey,ownerAdbKeys } from '../../util/adbkeyutil.js'
import * as apiutil from '../../util/apiutil.js'
import datautil from '../../util/datautil.js'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import srv from '../../util/srv.js'
import { DealerSocket } from '../../util/zmqsocket.js'
import { AppTransport } from '../../wire/app-transport.js'
import { WireRouter } from '../../wire/router.js'
import { TransactionManager } from '../../wire/transmanager.js'
import wireutil from '../../wire/util.js'
import {
AirplaneModeEvent,
BatteryEvent,
CapabilitiesMessage,
ConnectivityEvent,
DeleteUserMessage,
DeviceAbsentMessage,
DeviceBrowserMessage,
DeviceChangeMessage,
DeviceGroupChangeMessage,
DeviceIdentityMessage,
DeviceIntroductionMessage,
DeviceLogcatEntryMessage,
DeviceLogMessage,
DevicePresentMessage,
DeviceReadyMessage,
DeviceStatusMessage,
GetServicesAvailabilityMessage,
GroupChangeMessage,
GroupMessage,
GroupUserChangeMessage,
InstalledApplications,
JoinGroupByAdbFingerprintMessage,
JoinGroupMessage,
LeaveGroupMessage,
PhoneStateEvent,
RotationEvent,
ShellCommandMessage,
SilentDeviceEvent,
SizeIosDevice,
TemporarilyUnavailableMessage,
UngroupMessage,
UpdateAccessTokenMessage,
UpdateRemoteConnectUrl,
UserChangeMessage
} from '../../wire/wire.js'
import generateToken from '../api/helpers/generateToken.js'
import auth from './middleware/auth.js'
import cookieSession from './middleware/cookieSession.js'
import ip from './middleware/remoteIp.js'
import { ClientDispatcher } from './support/clientDispatcher.js'
import { registerDeviceCommands,type DeviceCommands } from './support/device-command-handlers.js'
import { DeviceOwnership } from './support/deviceOwnership.js'
import { SilentDeviceDispatcher } from './support/silent-device-dispatcher.js'
import { registerSilentNamespace } from './support/silent-session.js'
import { describeSocketEvent } from './support/audit.js'
import { recordAudit } from '../../db/audit.js'

interface Options {
    port: number
    secret: string
    ssid: string
    storageUrl: string
    endpoints: {
        proxy: string[]
    }
}

export default (async (options: Options) => {
    const log = logger.createLogger('websocket')
    const server = http.createServer()

    const io = new Server(server, {
        serveClient: false,
        transports: ['websocket'],
        pingTimeout: 60000,
        pingInterval: 30000
    })

    // One DEALER to the proxy. AppTransport wraps it; TransactionManager owns
    // request/reply correlation with optional progress streaming.
    const dealer = new DealerSocket({probeRouter: true})
    try {
        await Promise.all(options.endpoints.proxy.map((endpoint) =>
            srv.resolve(endpoint).then((records) =>
                srv.attempt(records, (record) => {
                    log.info('Sending to proxy "%s"', record.url)
                    dealer.connect(record.url)
                    return Promise.resolve(true)
                })
            )
        ))
    }
    catch (err: unknown) {
        log.fatal('Unable to connect to proxy endpoint: %s', (err && errorMessage(err)) || err)
        return lifecycle.fatal()
    }

    const transport = new AppTransport(dealer)
    const txmanager = new TransactionManager(transport)
    await db.connect()

    // Resolve provider.name from Mongo for a given serial.
    const resolveProvider = async (serial: string): Promise<string | undefined> => {
        try {
            const device = await dbapi.loadDeviceBySerial(serial)
            return device?.provider?.name
        }
        catch (err: unknown) {
            log.warn('Could not resolve provider for %s: %s', serial, errorMessage(err))
            return undefined
        }
    }

    // The frequent per-device events (battery, network, rotation, status...) carry nothing that
    // depends on the client: they go to the room of the device, which holds exactly the
    // connections that can see it. Socket.IO encodes a room broadcast once for all its members;
    // an emit per connection serialised the same payload for every open tab.
    const deviceRoom = (serial: string) => `device:${serial}`
    const toDevice = (serial: string, event: string, payload: unknown) => {
        if (serial) {io.to(deviceRoom(serial)).emit(event, payload)}
    }

    // One router decodes broadcasts; dispatchers select the relevant client handlers.
    const hub = new ClientDispatcher()
    const silentEvents = new SilentDeviceDispatcher(error => log.warn('Silent event handler failed: %s', error))
    const route = new WireRouter()
        .on(SilentDeviceEvent, (_ch, message) => silentEvents.dispatch(message))
        .on(UpdateAccessTokenMessage, (ch, m) => hub.dispatch('UpdateAccessTokenMessage', ch, m))
        .on(DeleteUserMessage, (ch, m) => hub.dispatch('DeleteUserMessage', ch, m))
        .on(DeviceChangeMessage, (ch, m) => hub.dispatch('DeviceChangeMessage', ch, m))
        .on(UserChangeMessage, (ch, m) => hub.dispatch('UserChangeMessage', ch, m))
        .on(GroupChangeMessage, (ch, m) => hub.dispatch('GroupChangeMessage', ch, m))
        .on(DeviceGroupChangeMessage, (ch, m) => hub.dispatch('DeviceGroupChangeMessage', ch, m))
        .on(GroupUserChangeMessage, (ch, m) => hub.dispatch('GroupUserChangeMessage', ch, m))
        .on(DeviceLogMessage, (ch, m) => hub.dispatch('DeviceLogMessage', ch, m))
        .on(DeviceIntroductionMessage, (ch, m) => {
            // Introduction protobufs carry no group. Resolve it once before fan-out.
            dbapi.loadDeviceBySerial(m.serial).then((device) => {
                if (device) {hub.dispatch('DeviceIntroductionMessage', ch, {...m, group: device.group})}
            }).catch((err) => log.warn('Could not resolve introduced device: %s', errorMessage(err)))
        })
        .on(DeviceReadyMessage, (ch, m) => hub.dispatch('DeviceReadyMessage', ch, m))
        .on(DevicePresentMessage, (_ch, m) => toDevice(m.serial, 'device.change', {important: true, data: {serial: m.serial, present: true}}))
        .on(DeviceAbsentMessage, (ch, m) => hub.dispatch('DeviceAbsentMessage', ch, m))
        .on(InstalledApplications, (ch, m) => hub.dispatch('InstalledApplications', ch, m))
        .on(JoinGroupMessage, (ch, m) => hub.dispatch('JoinGroupMessage', ch, m))
        .on(JoinGroupByAdbFingerprintMessage, (ch, m) => hub.dispatch('JoinGroupByAdbFingerprintMessage', ch, m))
        .on(LeaveGroupMessage, (ch, m) => hub.dispatch('LeaveGroupMessage', ch, m))
        .on(DeviceStatusMessage, (_ch, m) => toDevice(m.serial, 'device.change', {important: true, data: {...m, likelyLeaveReason: 'status_change'}}))
        // Enriched once here, not by every connection: the hub shares one frozen copy
        .on(DeviceIdentityMessage, (_ch, m) => toDevice(m.serial, 'device.change', {important: true, data: datautil.applyData(m)}))
        .on(SizeIosDevice, (ch, m) => hub.dispatch('SizeIosDevice', ch, m))
        .on(DeviceLogcatEntryMessage, (ch, m) => hub.dispatch('DeviceLogcatEntryMessage', ch, m))
        .on(AirplaneModeEvent, (_ch, m) => toDevice(m.serial, 'device.change', {important: true, data: {serial: m.serial, airplaneMode: m.enabled}}))
        .on(BatteryEvent, (_ch, {serial, ...battery}) => toDevice(serial, 'device.change', {important: false, data: {serial, battery}}))
        .on(GetServicesAvailabilityMessage, (_ch, {serial, ...service}) => toDevice(serial, 'device.change', {important: true, data: {serial, service}}))
        .on(DeviceBrowserMessage, (_ch, {serial, ...browser}) =>
            toDevice(serial, 'device.change', {important: true, data: datautil.applyBrowsers({serial, browser})}))
        .on(ConnectivityEvent, (_ch, {serial, ...network}) => toDevice(serial, 'device.change', {important: false, data: {serial, network}}))
        .on(PhoneStateEvent, (_ch, {serial, ...network}) => toDevice(serial, 'device.change', {important: false, data: {serial, network}}))
        .on(RotationEvent, (_ch, m) => toDevice(m.serial, 'device.change', {important: false, data: {serial: m.serial, display: {rotation: m.rotation}}}))
        .on(CapabilitiesMessage, (_ch, m) => toDevice(m.serial, 'device.change', {
            important: false, data: {serial: m.serial, capabilities: {hasTouch: m.hasTouch, hasCursor: m.hasCursor}}
        }))
        .on(TemporarilyUnavailableMessage, (ch, m) => hub.dispatch('TemporarilyUnavailableMessage', ch, m))
        .on(UpdateRemoteConnectUrl, (ch, m) => hub.dispatch('UpdateRemoteConnectUrl', ch, m))
        .handler()

    transport.on('broadcast', (body) => route('', body))
    transport.registerBroadcast()

    io.use(cookieSession({
        name: options.ssid,
        keys: [options.secret]
    }))
    io.use(ip({
        trust: () => true
    }))
    io.use(auth({secret: options.secret}))
    registerSilentNamespace(io, transport, txmanager, silentEvents, options)

    // Every connection receives the same shared message object for a broadcast, so what does not
    // depend on the connection is worked out once per broadcast rather than once per socket.
    const inspected = new WeakMap<object, ReturnType<typeof broadcastContext> | null>()
    const inspectBroadcast = (type: string, message: unknown) => {
        if (!isRecord(message)) {return null}
        const known = inspected.get(message)
        if (known !== undefined) {return known}
        let valid: boolean
        if (type === 'DeviceNoteChanged') {
            valid = typeof message.serial === 'string' && typeof message.notes === 'string'
        }
        else {
            const schema: unknown = Reflect.get(wireMessages, type)
            valid = schema instanceof RuntimeMessageType && schema.isAssignable(message)
        }
        const context = valid ? broadcastContext(message) : null
        inspected.set(message, context)
        return context
    }
    // A booking change triggered two Mongo reads per connected client; now one pair per broadcast
    const bookingLookups = new WeakMap<object, Promise<[Awaited<ReturnType<typeof AllModel.getInstalledApplications>> | undefined, Awaited<ReturnType<typeof dbapi.loadDeviceBySerial>>]>>()
    const bookingDetails = (message: import('../../wire/wire.js').JoinGroupMessage) => {
        let lookup = bookingLookups.get(message)
        if (!lookup) {
            lookup = Promise.all([
                AllModel.getInstalledApplications({serial: message.serial}).catch(() => undefined),
                dbapi.loadDeviceBySerial(message.serial)
            ])
            bookingLookups.set(message, lookup)
        }
        return lookup
    }

    io.on('connection', async (socket) => {
        const req = socket.request
        if (!isAuthenticatedRequest(req)) {
            socket.disconnect(true)
            return
        }
        const user = req.user
        const tokenScope = req.tokenScope ?? 'full'
        const ownership = new DeviceOwnership()
        const pendingBookingUpdates = new Map<string, symbol>()
        // Membership of a device's room follows visibility, so room broadcasts reach the same
        // connections that the per-connection filter below lets through
        const visible = new Set<string>()
        const visibleDevices = {
            has: (serial: string) => visible.has(serial),
            add: (serial: string) => {
                if (!visible.has(serial)) {
                    visible.add(serial)
                    void socket.join(deviceRoom(serial))
                }
            },
            delete: (serial: string) => {
                if (visible.delete(serial)) {void socket.leave(deviceRoom(serial))}
            },
        }
        const visibleReady = dbapi.loadDevices(user.groups.subscribed).then((devices) => {
            for (const device of devices) {visibleDevices.add(device.serial)}
        })

        user.ip = typeof socket.handshake.query.uip === 'string' ? socket.handshake.query.uip : req.ip
        socket.emit('socket.ip', user.ip)

        // Seed ownership from DB so that touch/commands work immediately after
        // a page refresh (ownership is otherwise empty until the next
        // JoinGroupMessage broadcast, which the device won't re-send if it's
        // already in the group).
        const ownershipReady = dbapi.loadUserDevices(user.email).then((devices) => devices
            .filter((d) => d.provider?.name)
            .map((d) => ({serial: d.serial, providerName: d.provider.name}))
        ).then((owned) => {
            for (const {serial, providerName} of owned) {
                ownership.claim(serial, providerName)
            }
        }).catch(() => {/* non-fatal: ownership stays empty, next JoinGroup will fix it */})

        // Resolves provider.name for a serial, checking the ownership cache first.
        const providerFor = async (serial: string): Promise<string | undefined> => {
            const cached = ownership.providerOf(serial)
            if (cached) {
                return cached
            }
            const providerName = await resolveProvider(serial)
            if (providerName) {
                ownership.rememberProvider(serial, providerName)
            }
            return providerName
        }

        // Fire-and-forget command to the owned device.
        const sendOwned: DeviceCommands['send'] = async (serial, type, message) => {
            if (!ownership.isOwned(serial) || !visibleDevices.has(serial)) {
                return
            }
            const providerName = await providerFor(serial)
            if (!providerName) {
                return
            }
            void transport.sendCommand(providerName, serial, wireutil.pack(type, message))
        }

        // Runs a device transaction and relays progress/result to the client's
        // response channel via tx.progress / tx.done events.
        const runTx = async <T extends object>(
            serial: string,
            responseChannel: string,
            messageType: MessageType<T>,
            message: T,
            {timeout, requireOwned = true, onSuccess}: {
                timeout?: number; requireOwned?: boolean; onSuccess?: (providerName: string) => void
            } = {}
        ) => {
            if (requireOwned && !ownership.isOwned(serial)) {
                socket.emit('tx.done', responseChannel, {source: serial, success: false, data: 'not_owner'})
                return
            }
            if (!visibleDevices.has(serial)) {
                socket.emit('tx.done', responseChannel, {source: serial, success: false, data: 'forbidden'})
                return
            }
            if (!requireOwned && !await dbapi.loadDevice(user.groups.subscribed, serial)) {
                socket.emit('tx.done', responseChannel, {source: serial, success: false, data: 'forbidden'})
                return
            }
            const providerName = await providerFor(serial)
            if (!providerName) {
                socket.emit('tx.done', responseChannel, {success: false, data: 'no_provider'})
                return
            }
            try {
                const result = await txmanager.runTransaction(providerName, serial, messageType, message, {
                    timeout,
                    onProgress: (data, progress, seq) =>
                        socket.emit('tx.progress', responseChannel, {source: serial, seq, data, progress})
                })
                onSuccess?.(providerName)
                socket.emit('tx.done', responseChannel, {
                    source: serial,
                    success: result.success,
                    data: result.data,
                    body: result.body && Object.keys(result.body).length ? JSON.stringify(result.body) : undefined
                })
            }
            catch (err: unknown) {
                socket.emit('tx.done', responseChannel, {
                    source: serial,
                    success: false,
                    data: isRecord(err) && typeof errorDetails(err).data === 'string' ? errorDetails(err).data : 'fail'
                })
            }
        }

        let disconnectSocket!: () => void

        // Per-connection broadcast handler map registered into the hub.
        const handlers = {
            DeviceNoteChanged: (_ch: string, message: {serial: string; notes: string}) => {
                socket.emit('device.change', {important: true, data: message})
            },
            UpdateAccessTokenMessage: () => {
                socket.emit('user.keys.accessToken.updated')
            },
            // Only disconnect the socket of the user that was actually deleted.
            DeleteUserMessage: (_ch: string, message: import('../../wire/wire.js').DeleteUserMessage) => {
                if (message.email === user.email) {
                    disconnectSocket()
                }
            },
            DeviceChangeMessage: (_ch: string, message: import('../../wire/wire.js').DeviceChangeMessage) => {
                if (!message.device?.group?.id || !message.device.group.origin) {return}
                if (user.groups.subscribed.indexOf(message.device.group.id) > -1) {
                    socket.emit('device.change', {
                        important: true,
                        data: {
                            serial: message.device.serial,
                            group: message.device.group
                        }
                    })
                }
                if (user.groups.subscribed.indexOf(message.device.group.origin) > -1 ||
                    user.groups.subscribed.indexOf(message.oldOriginGroupId) > -1) {
                    socket.emit('user.settings.devices.' + message.action, message)
                }
            },
            UserChangeMessage: (_ch: string, message: import('../../wire/wire.js').UserChangeMessage) => {
                if (user.privilege !== apiutil.ADMIN && message.user?.email !== user.email
                    && !message.groups.some((id: string) => user.groups.subscribed.includes(id))) {return}
                message.targets.forEach((target: string) => {
                    socket.emit('user.' + target + '.users.' + message.action, message)
                })
            },
            GroupChangeMessage: (_ch: string, message: import('../../wire/wire.js').GroupChangeMessage) => {
                if (!message.group?.owner) {return}
                if (user.privilege === 'admin' ||
                    user.email === message.group.owner.email ||
                    !apiutil.isOriginGroup(message.group.class) &&
                        (message.isChangedDates || message.isChangedClass || message.devices.length)) {
                    socket.emit('user.settings.groups.' + message.action, message)
                }
                if (message.subscribers.indexOf(user.email) > -1) {
                    socket.emit('user.view.groups.' + message.action, message)
                }
            },
            DeviceGroupChangeMessage: (_ch: string, message: import('../../wire/wire.js').DeviceGroupChangeMessage) => {
                if (!message.group) {return}
                if (user.groups.subscribed.indexOf(message.id) > -1) {
                    if (user.groups.subscribed.indexOf(message.group.id) > -1) {
                        socket.emit('device.updateGroupDevice', {
                            important: true,
                            data: {
                                serial: message.serial,
                                group: message.group
                            }
                        })
                    }
                    else {
                        socket.emit('device.removeGroupDevices', {important: true, devices: [message.serial]})
                    }
                }
                else if (user.groups.subscribed.indexOf(message.group.id) > -1) {
                    socket.emit('device.addGroupDevices', {important: true, devices: [message.serial]})
                }
            },
            GroupUserChangeMessage: (_ch: string, message: import('../../wire/wire.js').GroupUserChangeMessage) => {
                if (message.users.indexOf(user.email) > -1) {
                    if (message.isAdded) {
                        user.groups.subscribed = [...new Set([...user.groups.subscribed, message.id])]
                        if (message.devices.length) {
                            socket.emit('device.addGroupDevices', {important: true, devices: message.devices})
                        }
                    }
                    else {
                        if (message.devices.length) {
                            socket.emit('device.removeGroupDevices', {important: true, devices: message.devices})
                        }
                        if (message.isDeletedLater) {
                            setTimeout(() => {
                                user.groups.subscribed = user.groups.subscribed.filter((v: string) => v !== message.id)
                            }, 5000)
                        }
                        else {
                            user.groups.subscribed = user.groups.subscribed.filter((v: string) => v !== message.id)
                        }
                    }
                }
            },
            DeviceLogMessage: (_ch: string, message: import('../../wire/wire.js').DeviceLogMessage) => {
                socket.emit('logcat.log', message)
            },
            DeviceIntroductionMessage: (_ch: string, message: import('../../wire/wire.js').DeviceIntroductionMessage & {group: {id: string}}) => {
                if (message && message.group && user.groups.subscribed.indexOf(message.group.id) > -1) {
                    socket.emit('device.add', {
                        important: true,
                        data: {
                            serial: message.serial,
                            present: true,
                            provider: message.provider,
                            owner: null,
                            status: message.status,
                            ready: false,
                            reverseForwards: [],
                            group: message.group
                        }
                    })
                }
            },
            DeviceReadyMessage: (_ch: string, message: import('../../wire/wire.js').DeviceReadyMessage) => {
                socket.emit('device.change', {
                    important: true,
                    data: {
                        serial: message.serial,
                        channel: message.channel,
                        owner: null,
                        ready: true,
                        reverseForwards: [],
                    }
                })
            },
            DeviceAbsentMessage: (_ch: string, message: import('../../wire/wire.js').DeviceAbsentMessage) => {
                ownership.release(message.serial)
                socket.emit('device.remove', {
                    important: true,
                    data: {
                        serial: message.serial,
                        present: false,
                        likelyLeaveReason: 'device_absent'
                    }
                })
            },
            InstalledApplications: (_ch: string, message: import('../../wire/wire.js').InstalledApplications) => {
                socket.emit('device.applications', {
                    important: true,
                    data: {
                        serial: message.serial,
                        applications: message.applications
                    }
                })
            },
            DeviceLogcatEntryMessage: (_ch: string, message: import('../../wire/wire.js').DeviceLogcatEntryMessage) => {
                socket.emit('logcat.entry', message)
            },
            JoinGroupMessage: (_ch: string, message: import('../../wire/wire.js').JoinGroupMessage) => {
                const update = Symbol()
                pendingBookingUpdates.set(message.serial, update)
                // Track ownership by serial (provider resolved lazily on first command).
                if (message.owner && message.owner.email === user.email) {
                    ownership.claim(message.serial, ownership.providerOf(message.serial) ?? '')
                    providerFor(message.serial).catch(() => {})
                }
                else {
                    ownership.release(message.serial)
                }

                bookingDetails(message)
                    .then(([applications, device]) => {
                        // A later renewal or release supersedes this asynchronous lookup.
                        if (pendingBookingUpdates.get(message.serial) !== update) {return}
                        pendingBookingUpdates.delete(message.serial)
                        socket.emit(`device.application-${message.serial}`, {applications})
                        socket.emit('device.change', {
                            important: true,
                            data: datautil.applyOwner({
                                serial: message.serial,
                                owner: message.owner,
                                likelyLeaveReason: 'owner_change',
                                usage: message.usage,
                                statusChangedAt: device?.statusChangedAt,
                                bookedBefore: device?.bookedBefore,
                                applications
                            }, user)
                        })
                    })
                    .catch(() => {
                        if (pendingBookingUpdates.get(message.serial) !== update) {return}
                        pendingBookingUpdates.delete(message.serial)
                        socket.emit('device.change', {
                            important: true,
                            data: datautil.applyOwner({
                                serial: message.serial,
                                owner: message.owner,
                                likelyLeaveReason: 'owner_change',
                                usage: message.usage
                            }, user)
                        })
                    })
            },
            JoinGroupByAdbFingerprintMessage: (_ch: string, message: import('../../wire/wire.js').JoinGroupByAdbFingerprintMessage) => {
                socket.emit('user.keys.adb.confirm', {
                    title: message.comment,
                    fingerprint: message.fingerprint
                })
            },
            LeaveGroupMessage: (_ch: string, message: import('../../wire/wire.js').LeaveGroupMessage) => {
                pendingBookingUpdates.delete(message.serial)
                ownership.release(message.serial)
                socket.emit('device.change', {
                    important: true,
                    data: datautil.applyOwner({
                        serial: message.serial,
                        owner: null,
                        usage: null,
                        bookedBefore: 0,
                        likelyLeaveReason: message.reason
                    }, user)
                })
            },
            SizeIosDevice: (_ch: string, message: import('../../wire/wire.js').SizeIosDevice) => {
                socket.emit('device.change', {
                    important: true,
                    data: {
                        serial: message.id,
                        display: {
                            width: message.width,
                            height: message.height,
                            scale: message.scale,
                            url: message.url
                        }
                    }
                })
            },
            TemporarilyUnavailableMessage: (_ch: string, message: import('../../wire/wire.js').TemporarilyUnavailableMessage) => {
                socket.emit('temporarily-unavailable', {
                    data: {serial: message.serial, removeConnectUrl: true}
                })
            },
            UpdateRemoteConnectUrl: (_ch: string, message: import('../../wire/wire.js').UpdateRemoteConnectUrl) => {
                socket.emit('device.change', {important: true, data: {serial: message.serial}})
            }
        }

        // Filter before invoking per-client handlers; never fan a private event out globally.
        const scopedHandlers = Object.fromEntries(Object.entries(handlers).map(([type, handler]) => [type,
            (channel: string, message: unknown) => {
                const context = inspectBroadcast(type, message)
                if (!context) {return}
                const serial = context.serial ?? (type === 'SizeIosDevice' ? context.id : undefined)
                if (type === 'DeviceIntroductionMessage' && context.groupId !== undefined && user.groups.subscribed.includes(context.groupId)) {
                    if (serial) {visibleDevices.add(serial)}
                }
                if (type === 'DeviceGroupChangeMessage') {
                    if (context.groupId !== undefined && user.groups.subscribed.includes(context.groupId)) {if (serial) {visibleDevices.add(serial)}}
                    else {
                        if (serial) {visibleDevices.delete(serial)}
                        if (serial) {ownership.release(serial)}
                        if (serial) {pendingBookingUpdates.delete(serial)}
                    }
                }
                if (type === 'GroupUserChangeMessage' && context.users.includes(user.email)) {
                    for (const device of context.devices) {
                        if (context.isAdded) {visibleDevices.add(device)}
                        else {
                            visibleDevices.delete(device)
                            ownership.release(device)
                            pendingBookingUpdates.delete(device)
                        }
                    }
                }
                if (serial && !visibleDevices.has(serial) && type !== 'DeviceGroupChangeMessage') {return}
                if (['DeviceLogMessage', 'DeviceLogcatEntryMessage', 'InstalledApplications'].includes(type)
                    && (!serial || !ownership.isOwned(serial))) {return}
                if (type === 'JoinGroupByAdbFingerprintMessage' && context.currentGroup !== user.group) {return}
                Reflect.apply(handler, undefined, [channel, message])
                if (type === 'DeviceAbsentMessage') {if (serial) {visibleDevices.delete(serial)}}
            }
        ]))
        try {
            await Promise.all([visibleReady, ownershipReady])
        }
        catch (err: unknown) {
            log.error('Could not load visible devices: %s', errorMessage(err))
            socket.disconnect(true)
            return
        }
        if (socket.disconnected) {return}
        hub.add(socket.id, scopedHandlers)

        const on = <Payload>(event: string, parse: (value: unknown) => Payload, handler: (payload: Payload) => unknown) =>
            socket.on(event, (...args: unknown[]) => {
                const fail = (err: unknown) => {
                    log.warn('Client operation %s failed: %s', event, errorMessage(err))
                    socket.emit('operation.error', {event, code: 'operation_failed'})
                }
                // Only a full token may manage tokens or settings, so a narrow
                // token cannot be traded for a wider one
                if (tokenScope !== 'full' && (event.startsWith('user.keys.accessToken.') || event.startsWith('user.settings.'))) {
                    socket.emit('operation.error', {event, code: 'forbidden_scope'})
                    return
                }
                try {return Promise.resolve(handler(parse(args[0]))).catch(fail)}
                catch (err) {fail(err)}
            })

        new Promise<void>((resolve) => {
            disconnectSocket = resolve
            socket.on('disconnect', () => resolve())

            on('device.note', clientPayloads.note, async (data) => {
                const device = await AllModel.loadDevice(user.groups.subscribed, data.serial)
                if (!device) {return}
                await AllModel.setDeviceNote(data.serial, data.note)
                hub.dispatch('DeviceNoteChanged', '', {serial: device.serial, notes: data.note})
            })

            on('user.settings.update', clientPayloads.settings, (data) => {
                if (data.alertMessage === undefined) {
                    return UserModel.updateUserSettings(user.email, data)
                }
                else if (user.privilege === apiutil.ADMIN) {
                    return UserModel.updateUserSettings(apiutil.STF_ADMIN_EMAIL, data)
                }
            })

            // Through on(): a narrow token must not reset settings either
            on('user.settings.reset', () => ({}), () => UserModel.resetUserSettings(user.email))

            on('user.keys.accessToken.generate', clientPayloads.generateToken, async (data) => {
                try {
                    const {title, lifetime, scope} = data
                    const token = generateToken(user, options.secret, lifetime, scope)
                    await AllModel.saveUserAccessToken(user.email, {
                        title,
                        id: token.id,
                        jwt: token.jwt,
                        expiresAt: token.expiresAt
                    })
                    socket.emit('user.keys.accessToken.generated', {title, token: token.jwt})
                }
                catch (err: unknown) {
                    log.error('Failed to generate access token: %s', errorMessage(err))
                }
            })

            on('user.keys.accessToken.remove', clientPayloads.removeToken, async (data) => {
                const isAdmin = user.privilege === apiutil.ADMIN
                const email = (isAdmin ? data.email : null) || user.email
                await AllModel.removeUserAccessToken(email, data.title)
                socket.emit('user.keys.accessToken.updated')
            })

            on('user.keys.adb.add', clientPayloads.addKey, async (data) => {
                try {
                    const key = await Adb.util.parsePublicKey(data.key)
                    const added = await UserModel.insertUserAdbKey(user.email, {
                        title: data.title,
                        fingerprint: key.fingerprint,
                        publicKey: encodePublicKey(key)
                    })
                    if (!added) {
                        socket.emit('user.keys.adb.error', {message: 'Key was already added'})
                        return
                    }
                    socket.emit('user.keys.adb.added', {title: data.title, fingerprint: key.fingerprint})
                }
                catch (err: unknown) {
                    socket.emit('user.keys.adb.error', {message: errorMessage(err)})
                }
            })

            on('user.keys.adb.accept', clientPayloads.acceptKey, async (data) => {
                const added = await UserModel.insertUserAdbKey(user.email, {
                    title: data.title,
                    fingerprint: data.fingerprint
                })
                if (added) {
                    socket.emit('user.keys.adb.added', {title: data.title, fingerprint: data.fingerprint})
                }
            })

            on('user.keys.adb.remove', clientPayloads.removeKey, async (data) => {
                await UserModel.deleteUserAdbKey(user.email, data.fingerprint)
                socket.emit('user.keys.adb.removed', data)
            })

            on('shell.settings.execute', clientPayloads.command, async (data) => {
                if (user.privilege !== apiutil.ADMIN) {
                    return
                }
                const {command} = data
                const devices = await AllModel.loadDevices()
                devices.forEach((device) => {
                    if (device.provider?.name) {
                        void transport.sendCommand(device.provider.name, device.serial,
                            wireutil.pack(ShellCommandMessage, {command, timeout: 10000}))
                    }
                })
            })

            socket.onAny((event: string, ...args: unknown[]) => {
                const entry = describeSocketEvent(event, args)
                if (entry) {
                    void recordAudit({
                        ...entry,
                        source: 'websocket',
                        actor: {email: user.email, name: user.name, privilege: user.privilege},
                    })
                }
            })

            registerDeviceCommands(socket, {
                send: sendOwned,
                run: runTx,
                acquire: async (serial, rc, data) => {
                    try {
                        // The device takes over on any GroupMessage: only an admin may
                        // take a device that another user is holding
                        const device = await dbapi.loadDevice(user.groups.subscribed, serial)
                        if (!device) {
                            socket.emit('tx.done', rc, {source: serial, success: false, data: 'forbidden'})
                            return
                        }
                        const ownerEmail = device?.owner?.email
                        if (ownerEmail && ownerEmail !== user.email && user.privilege !== apiutil.ADMIN) {
                            socket.emit('tx.done', rc, {source: serial, success: false, data: 'device_in_use'})
                            return
                        }
                        const keys = await UserModel.getUserAdbKeys(user.email)
                        await runTx(serial, rc, GroupMessage, {
                            owner: {email: user.email, name: user.name, group: user.group ?? ''},
                            timeout: data.timeout || undefined,
                            requirements: wireutil.toDeviceRequirements(data.requirements),
                            ...ownerAdbKeys(keys)
                        }, {
                            requireOwned: false,
                            // Confirm local ownership before acknowledging acquisition. The
                            // processor broadcast can arrive after the transaction reply.
                            onSuccess: provider => ownership.claim(serial, provider)
                        })
                    }
                    catch (err: unknown) {
                        socket.emit('tx.done', rc, {source: serial, success: false, data: errorMessage(err) || 'fail'})
                    }
                },
                release: async (serial, rc, data) => {
                    await runTx(serial, rc, UngroupMessage, {
                        requirements: wireutil.toDeviceRequirements(data.requirements)
                    })
                }
            }, req.internalJwt)

            // Legacy operations that are not part of the shared device controls.
            socket.on('storage.upload', async (serial, rc, data) => {
                if (!ownership.isOwned(serial)) {
                    return
                }
                try {
                    // A storage unit that hangs must not keep the request open forever
                    const response = await fetch(`${options.storageUrl}api/v1/resources?channel=${encodeURIComponent(String(rc))}`, {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({url: data.url}),
                        signal: AbortSignal.timeout(60_000)
                    })
                    if (!response.ok) {throw new Error(`storage answered ${response.status}`)}
                }
                catch (err: unknown) {
                    log.error('Storage upload had an error: %s', err instanceof Error ? caughtErrorStack(err) : String(err))
                    socket.emit('tx.cancel', rc, {success: false, data: 'fail_upload'})
                }
            })


            on('policy.accept', () => ({}), () => UserModel.acceptPolicy(user.email))
        })
            .finally(() => {
                hub.remove(socket.id)
                socket.disconnect(true)
            })
            .catch((err) => {
                log.error('Client had an error, disconnecting due to probable loss of integrity: %s', err instanceof Error ? err.stack : String(err))
            })
    })

    lifecycle.observe(() => {
        silentEvents.close()
        try {
            void transport.close()
        }
        catch {
            // No-op
        }
    })

    server.listen(options.port)
    log.info('Listening on port websockets %s', options.port)
})
