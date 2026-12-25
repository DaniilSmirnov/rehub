import {errorMessage as formatCaughtError} from '../util/validation.js'
//
// The device-side transport for the ROUTER/DEALER protocol.
//
// Two layers:
//   - DeviceWire: pure framing logic (no ZMQ, no timers) — testable in
//     isolation. Turns a plugin's `send(channel, envelope)` into wire frames
//     and remembers each inbound command's reply-path.
//   - DeviceTransport: ZMQ glue over a DealerSocket, exposing the interface
//     device plugins use (`send([channel, envelope])`,
//     `on('message', (channel, envelope))`).
//
// A device only ever speaks to its processor. The outbound kind depends on
// the channel argument to send():
//
//   known correlationId (command's Envelope.channel) -> [R, ...replyPath, envelope]
//   stale/unknown correlationId (txn_ prefix)        -> dropped (command timed out)
//   any other channel (global, group id, status)     -> [E, envelope]  (device event)
//
// Kind E carries every device-originated message that is NOT a reply: intros,
// heartbeats, status updates and group broadcasts. The processor decides by
// message type whether to consume it (dbapi) or forward it to the app side.
//
// A device receives commands as [D, providerName, serial, ...replyPath,
// envelope]. DeviceWire records the reply-path keyed by the command's
// correlationId and uses it when the plugin replies. An unknown correlationId
// is dropped.
//
import { EventEmitter } from 'events'
import { SilentDeviceRuntime } from '../units/base-device/support/silent-runtime.js'
import { InactivityMonitor } from '../util/inactivity-monitor.js'
import logger from '../util/logger.js'
import type { DealerSocket } from '../util/zmqsocket.js'
import { classifyFrames,CORRELATION_PREFIX,encodeEvent,encodeReply,KIND } from './frame.js'
import { Any } from './google/protobuf/any.js'
import wireutil from './util.js'
import {
AcquireSilentDevice,
DescribeSilentDevice,
DeviceRegisteredMessage,
Envelope,
GroupMessage,
ProbeMessage,
ReleaseSilentDevice,
SilentDeviceSnapshot,
UngroupMessage
} from './wire.js'

// Append just the protobuf channel field. Last-occurrence-wins semantics
// preserve the payload without decoding it, including multi-byte string lengths.
function injectChannelField(envelope: Buffer, channel: string): Buffer {
    return Buffer.concat([envelope, Buffer.from(Envelope.toBinary({channel}))])
}

const log = logger.createLogger('wire:device-transport')

// How often to sweep expired reply-paths out of the DeviceWire map.
const SWEEP_INTERVAL = 60 * 1000

export interface DeviceWireOptions {
    // How long (ms) to remember a command's reply-path before sweeping it.
    ttl?: number
    // Injectable clock for testing.
    clock?: () => number
    maxPendingCommands?: number
}

export interface InboundCommand {
    // The correlationId the command carried (Envelope.channel), handed to the
    // plugin as the "channel" it used to receive on.
    channel: string
    // The Envelope body frame, to be decoded by the WireRouter as before.
    envelope: Buffer
}

interface PendingReplyPath {
    // The reply-path frames (identities) to send the reply back along.
    replyPath: Buffer[]
    // The correlationId (Envelope.channel of the inbound command) — cached here
    // so reply() never needs to decode the reply envelope again.
    correlationId: string
    // Keep deduplication at least until the command deadline, even for long jobs.
    expiresAt: number
}

const DEFAULT_TTL = 5 * 60 * 1000 // 5 minutes: longer than any transaction.

export class DeviceWire {
    private maxPendingCommands: number
    private ttl: number
    private clock: () => number
    // correlationId -> the reply-path of the command that carried it.
    private replyPaths = new Map<string, PendingReplyPath>()

    constructor(options: DeviceWireOptions = {}) {
        this.maxPendingCommands = options.maxPendingCommands ?? 10000
        this.ttl = options.ttl ?? DEFAULT_TTL
        this.clock = options.clock ?? Date.now
    }

    // Record an inbound command's reply-path and return the (channel, envelope)
    // for the plugin layer. Framing: [D, providerName, serial, ...replyPath, envelope].
    // The reply-path is everything between the serial frame and the body.
    receiveCommand(frames: Buffer[]): InboundCommand | null {
        const envelope = frames[frames.length - 1]
        const replyPath = frames.slice(3, frames.length - 1)
        const decoded = Envelope.fromBinary(envelope)
        const channel = decoded.channel ?? ''
        const now = this.clock()
        if (decoded.commandDeadline !== undefined &&
            (!Number.isFinite(decoded.commandDeadline) || decoded.commandDeadline <= now)) {return null}
        if (channel.startsWith(CORRELATION_PREFIX)) {
            // Never execute the same transaction twice within the retention window.
            if (this.replyPaths.has(channel)) {return null}
            if (this.replyPaths.size >= this.maxPendingCommands) {
                this.sweep()
                if (this.replyPaths.size >= this.maxPendingCommands) {return null}
            }
        }
        if (channel) {
            if (!this.replyPaths.has(channel) && this.replyPaths.size >= this.maxPendingCommands) {return null}
            this.replyPaths.set(channel, {replyPath, correlationId: channel, expiresAt: Math.max(now + this.ttl, decoded.commandDeadline ?? 0)})
        }
        return {channel, envelope}
    }

    // Translate a plugin's send([channel, envelope]) into outbound frames.
    // Returns null when the send should be dropped (unknown correlationId).
    send(channel: string, envelope: Buffer): Buffer[] | null {
        const pending = this.replyPaths.get(channel)
        if (pending) {
            // Do NOT delete the reply-path here: a single command may produce
            // several replies (streaming progress chunks then a final okay), all
            // on the same correlationId. The path is kept until the TTL sweep.
            return this.reply(pending, envelope)
        }

        // An unknown correlationId: the command timed out and its reply-path
        // was swept. Drop rather than mis-deliver as an event.
        if (channel.startsWith(CORRELATION_PREFIX)) {
            return null
        }

        // Anything else (global, group id, status update) is a device event.
        return encodeEvent(envelope)
    }

    // Drop reply-paths older than the TTL so the map cannot grow without bound
    // (a command whose reply never came would otherwise leak).
    sweep() {
        const now = this.clock()
        for (const [channel, pending] of this.replyPaths) {
            if (pending.expiresAt < now) {
                this.replyPaths.delete(channel)
            }
        }
    }

    private reply(pending: PendingReplyPath, envelope: Buffer): Buffer[] {
        // The reply envelope (from wireutil.reply(...)) carries no channel; the
        // requester's TransactionManager matches replies by Envelope.channel, so we
        // inject the correlationId via binary field append (proto field 3) instead
        // of a full decode/encode round-trip.
        const withChannel = injectChannelField(envelope, pending.correlationId)
        return encodeReply(pending.replyPath, withChannel)
    }
}

// The plugin-facing device transport over a DEALER. Mirrors the shape plugins
// already use (`send`, `on('message')`) so no plugin needs to change.
export class DeviceTransport extends EventEmitter {
    readonly silent?: SilentDeviceRuntime
    private wire: DeviceWire
    private sweepTimer?: NodeJS.Timeout
    private closed = false

    constructor(
        private dealer: DealerSocket,
        silentOptions?: {
            providerName: string
            serial: string
            allowedEmails?: string[]
            inactivityTimeout?: number
            hideHeader?: boolean
        },
        readonly inactivity = new InactivityMonitor()
    ) {
        super()
        this.wire = new DeviceWire()
        if (silentOptions) {
            this.silent = new SilentDeviceRuntime(silentOptions.providerName, silentOptions.serial,
                silentOptions.allowedEmails ?? [], json => this.send([wireutil.global, wireutil.pack(SilentDeviceSnapshot, {json})]),
                inactivity, silentOptions.inactivityTimeout ?? 0, silentOptions.hideHeader ?? false)
        }

        this.dealer.on('frames', (frames) => {
            try {
                this.onFrames(frames)
            }
            catch (err: unknown) {
                log.error('Inbound framing error: %s', formatCaughtError(err) || err)
            }
        })

        this.sweepTimer = setInterval(() => this.wire.sweep(), SWEEP_INTERVAL)
        this.sweepTimer.unref?.()
    }

    private onFrames(frames: Buffer[]) {
        // probeRouter/empty keepalive frames — ignore.
        if (!frames.length || (frames.length === 1 && frames[0].length === 0)) {
            return
        }
        // The device DEALER has already stripped any identity frame.
        const {kind} = classifyFrames(frames, {routerPrepended: false})
        if (kind === KIND.DEVICE) {
            const command = this.wire.receiveCommand(frames)
            if (!command) {return}
            const {channel, envelope} = command
            const decoded = Envelope.fromBinary(envelope)
            if (decoded.message && Any.contains(decoded.message, DescribeSilentDevice)) {
                void this.handleSilent(channel, decoded)
                return
            }

            if (this.silent) {
                const message = decoded.message
                if (!message) {
                    return
                }

                if (Any.contains(message, AcquireSilentDevice) || Any.contains(message, ReleaseSilentDevice)) {
                    void this.handleSilent(channel, decoded)
                    return
                }

                // Only the processor's direct registration/probe (empty reply path) bypasses ownership.
                if (!(frames.length === 4 && (Any.contains(message, DeviceRegisteredMessage) || Any.contains(message, ProbeMessage)))) {
                    try {
                        if (Any.contains(message, GroupMessage) || Any.contains(message, UngroupMessage)) {
                            throw new Error('not_owner')
                        }

                        this.silent.authorize(decoded.silentCommand)
                    }
                    catch {
                        if (channel) {this.send([channel, wireutil.reply(this.silent.serial).fail('not_owner')])}
                        return
                    }
                }
            }

            // Re-emit in the shape the WireRouter consumes.
            this.emit('message', channel, envelope)
        }

        // Any other kind targeted at a device is unexpected; drop silently.
    }

    private async handleSilent(channel: string, envelope: Envelope) {
        const reply = wireutil.reply(this.silent?.serial || '')
        try {
            if (!this.silent) {
                throw new Error('not_silent')
            }

            let result: object | undefined
            if (Any.contains(envelope.message!, DescribeSilentDevice)) {
                result = {device: this.silent.describe(Any.unpack(envelope.message!, DescribeSilentDevice).actor!)}
            }
            else if (Any.contains(envelope.message!, AcquireSilentDevice)) {
                const request = Any.unpack(envelope.message!, AcquireSilentDevice)
                result = await this.silent.acquire(request.actor!, request.instanceId)
            }
            else {
                this.silent.authorize(envelope.silentCommand)
                await this.silent.release()
            }

            this.send([channel, reply.okay('success', result)])
        }
        catch (err: unknown) {
            this.send([channel, reply.fail(formatCaughtError(err) || 'fail')])
        }
    }

    // Plugins call send([channel, envelope]); accept that array shape loosely
    // (callsites are untyped legacy JS).
    send(args: readonly unknown[]) {
        if (this.closed) {
            return
        }

        const [channel, payload] = args
        if (typeof channel !== 'string' || !(payload instanceof Uint8Array)) {
            throw new TypeError('Invalid device transport frame')
        }
        const envelope = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
        const out = this.wire.send(channel, envelope)
        if (!out) {
            return // Unknown/stale correlationId: do not update live state from a stale reply.
        }

        if (this.silent) {
            const decoded = Envelope.fromBinary(out[out.length - 1])
            const forward = !decoded.message || this.silent.observe(decoded.message)

            // State is already published as a snapshot. Keep intros, ready/absent, heartbeats and replies.
            if (!forward && out[0].toString() === KIND.EVENT) {return}
            decoded.silentEvent = this.silent.context()
            out[out.length - 1] = Buffer.from(Envelope.toBinary(decoded))
        }

        this.dealer.send(out).catch((err) =>
            log.warn('Undeliverable to processor: %s', err?.message))
    }

    async close() {
        if (this.closed) {
            return
        }

        try {
            await this.silent?.close()
        }
        finally {
            this.inactivity.stop()
            if (this.sweepTimer) {
                clearInterval(this.sweepTimer)
            }

            this.closed = true
            this.emit('close')
            this.removeAllListeners()

            try {
                await this.dealer.flush()
            }
            finally {
                await this.dealer.close()
            }
        }
    }
}
