import {isRecord, errorMessage} from '../../../util/validation.js'
import {parseSilentDeviceState} from '../../../wire/silent-device-state.js'
import {isIdentityRequest} from './authenticated-request.js'
import {errorDetails} from '../../../util/validation.js'
import type { Server, Socket } from 'socket.io'
import UserModel from '../../../db/models/user/index.js'
import { ownerAdbKeys } from '../../../util/adbkeyutil.js'
import type { AppTransport } from '../../../wire/app-transport.js'
import { Any } from '../../../wire/google/protobuf/any.js'
import type { SilentDeviceState } from '../../../wire/silent-device-state.js'
import type { TransactionManager } from '../../../wire/transmanager.js'
import {registerDeviceCommands, type DeviceCommands} from './device-command-handlers.js'
import {describeSocketEvent} from './audit.js'
import {recordAudit} from '../../../db/audit.js'
import {
AcquireSilentDevice,
DescribeSilentDevice,
Envelope,
ReleaseSilentDevice,
type SilentCommandContext
} from '../../../wire/wire.js'
import auth from '../middleware/auth.js'
import type { SilentDeviceDispatcher } from './silent-device-dispatcher.js'


export function registerSilentNamespace(
    io: Server,
    transport: AppTransport,
    txmanager: TransactionManager,
    events: SilentDeviceDispatcher,
    options: {secret: string}
) {
    const namespace = io.of('/silent')
    const described = new WeakMap<Socket, {device: SilentDeviceState; provider: string; serial: string}>()

    namespace.use(auth({secret: options.secret}))
    namespace.use(async (socket, next) => {
        const {provider, serial} = socket.handshake.auth

        if (
            typeof provider !== 'string' || typeof serial !== 'string'
            || !provider || !serial
            || provider.includes('\0') || serial.includes('\0')
        ) {
            return next(new Error('Invalid device address'))
        }

        const request = socket.request
        if (!isIdentityRequest(request)) {return next(new Error('Unauthorized'))}
        const user = request.user

        try {
            const result = await txmanager.runTransaction(provider, serial, DescribeSilentDevice, {
                actor: {email: user.email, name: user.name, group: user.group ?? '', adbKeys: [], adbPublicKeys: []}
            }, {timeout: 10_000})

            if (!isRecord(result.body)) {throw new Error('Invalid silent device response')}
            const device = parseSilentDeviceState(result.body.device)
            if (device.serial !== serial || device.provider.name !== provider) {throw new Error('Invalid silent device address')}
            described.set(socket, {device, provider, serial})
            next()
        }
        catch (err: unknown) {
            next(new Error(errorDetails(err).data || 'Device did not respond'))
        }
    })

    namespace.on('connection', socket => {
        const req = socket.request
        const description = described.get(socket)
        if (!isIdentityRequest(req) || !description) {socket.disconnect(); return}
        described.delete(socket)
        const user = req.user
        const {provider, serial, device} = description
        const instanceId = device.instanceId
        socket.onAny((event: string, ...args: unknown[]) => {
            const entry = describeSocketEvent(event, args)
            if (entry) {
                void recordAudit({...entry, source: 'websocket', actor: {email: user.email, name: user.name}})
            }
        })
        let lease: SilentCommandContext | undefined
        let sequence = -1
        let latestLeaseId: string | undefined

        const sendSnapshot = (snapshot: SilentDeviceState) => {
            const using = !!lease && snapshot.owner?.email === user.email
            socket.emit('device.change', {
                important: true,
                data: {
                    ...snapshot,
                    using,
                    remoteConnectUrl: using ? snapshot.remoteConnectUrl : null
                }
            })
        }

        sendSnapshot(device)

        const done = (rc: string, result: Partial<import('../../../wire/transmanager.js').TransactionResult>) => socket.emit('tx.done', rc, {
            source: serial,
            success: result.success !== false,
            data: result.data || 'success',
            body: result.body ? JSON.stringify(result.body) : undefined
        })

        const fail = (rc: string, err: unknown) =>
            done(rc, {success: false, data: errorDetails(err).data || errorMessage(err) || 'fail'})

        const check = (target: string) => {
            if (target !== serial || !lease) {
                throw new Error('not_owner')
            }

            return lease
        }

        const runTx: DeviceCommands['run'] = async (target, rc, type, message, opts = {}) => {
            try {
                const silentCommand = check(target)
                const result = await txmanager.runTransaction(provider, serial, type, message, {
                    timeout: opts.timeout, silentCommand,
                    onProgress: (data, progress, seq) =>
                        socket.emit('tx.progress', rc, {source: serial, data, progress, seq})
                })

                // A response from a released session cannot become a success for a new one.
                if (lease !== silentCommand) {
                    throw new Error('session_ended')
                }

                done(rc, result)
            }
            catch (err) {
                fail(rc, err)
            }
        }

        const sendOwned: DeviceCommands['send'] = async (target, type, message) => {
            const silentCommand = check(target)
            void transport.sendCommand(provider, serial, Envelope.toBinary({message: Any.pack(message, type), silentCommand}))
        }

        const invite = async (target: string, rc: string) => {
            try {
                if (target !== serial) {
                    throw new Error('Invalid device address')
                }

                const keys = await UserModel.getUserAdbKeys(user.email)
                const result = await txmanager.runTransaction(provider, serial, AcquireSilentDevice, {
                    instanceId,
                    actor: {
                        email: user.email,
                        name: user.name,
                        group: user.group ?? '',
                        adbKeys: keys.map((key) => key.fingerprint),
                        adbPublicKeys: ownerAdbKeys(keys).publicKeys
                    }
                }, {timeout: 60_000})

                if (!isRecord(result.body) || typeof result.body.leaseId !== 'string' || !result.body.leaseId ||
                    typeof result.body.sequence !== 'number' || !Number.isSafeInteger(result.body.sequence)) {
                    throw new Error('Invalid silent acquisition response')
                }
                const snapshot = parseSilentDeviceState(result.body.device)
                if (snapshot.instanceId !== instanceId || snapshot.serial !== serial || snapshot.provider.name !== provider) {
                    throw new Error('session_ended')
                }
                if (sequence > result.body.sequence && latestLeaseId !== result.body.leaseId) {
                    throw new Error('session_ended')
                }

                lease = {instanceId, leaseId: result.body.leaseId}

                // Replies and broadcasts can arrive through different sockets. Ignore older state.
                sequence = Math.max(sequence, result.body.sequence ?? -1)
                sendSnapshot(snapshot)

                // Lease credentials stay on the server.
                done(rc, {body: {device: {...snapshot, using: true}}})
            }
            catch (err) {
                fail(rc, err)
            }
        }
        const kick = async (target: string, rc: string) => {
            try {
                const silentCommand = check(target)
                await txmanager.runTransaction(provider, serial, ReleaseSilentDevice, {}, {silentCommand})
                lease = undefined
                done(rc, {})
            }
            catch (err) {
                fail(rc, err)
            }
        }

        registerDeviceCommands(socket, {send: sendOwned, run: runTx, acquire: invite, release: kick}, req.internalJwt)

        // Unimplemented platform commands must fail promptly instead of hanging a UI transaction.
        socket.onAny((event, _target, rc) => {
            if (socket.listenerCount(event) === 0 && typeof rc === 'string') {
                fail(rc, new Error('unsupported_operation'))
            }
        })

        const unsubscribe = events.subscribe(provider, serial, event => {
            if (event.context.instanceId !== instanceId) {
                lease = undefined
                socket.emit('silent.unavailable', 'device_restarted')
                socket.disconnect()
                return
            }

            if (event.context.sequence <= sequence) {
                return
            }

            sequence = event.context.sequence
            latestLeaseId = event.context.leaseId

            if (event.type === 'absent') {
                lease = undefined
                socket.emit('silent.unavailable', 'device_absent')
                socket.disconnect()
            }
            else if (event.type === 'snapshot') {
                if (lease && event.context.leaseId !== lease.leaseId) {
                    lease = undefined
                }

                sendSnapshot(event.snapshot)
            }
            else if (lease && event.context.leaseId === lease.leaseId) {
                socket.emit('logcat.entry', event.entry)
            }
        })

        socket.once('disconnect', () => {
            unsubscribe(); lease = undefined
        })
    })
}
