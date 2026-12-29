import {errorMessage as formatCaughtError} from './validation.js'
//
// Thin ROUTER/DEALER layer over native zeromq v6.
//
// Works with raw multipart Buffer[] as required by the frame protocol
// (lib/wire/frame.ts):
//   - a ROUTER prepends the sender routing id as frame 0 on receive, and takes
//     the target routing id as frame 0 on send;
//   - a DEALER receives body frames as-is and its identity is set once via
//     ZMQ_ROUTING_ID.
//
// With ZMQ_SECRET set, every socket runs CURVE (lib/util/zmqcurve.ts): only
// units that share the secret can connect to a ROUTER.
//
import { EventEmitter } from 'events'
import { Context,Dealer,Router } from 'zeromq'
import logger from './logger.js'
import { allowCurveClient,curveKeys,zapDomain } from './zmqcurve.js'

const log = logger.createLogger('util:zmqsocket')

// Shared ZMQ context so we don't spin up multiple io-thread pools.
let sharedContext: Context
const getSharedContext = () => {
    if (!sharedContext) {
        sharedContext = new Context({
            blocky: true,
            ioThreads: 4,
            ipv6: true,
            maxSockets: 8192,
        })
    }
    return sharedContext
}

const KEEPALIVE = Number(process.env.ZMQ_KEEPALIVE_INTERVAL || 30)

// Endpoints only this host can reach
const isLocalEndpoint = (address: string) =>
    /^(inproc|ipc):\/\//.test(address) || /^tcp:\/\/(127\.[\d.]+|localhost|\[?::1\]?):/.test(address)

const baseSocketOptions = () => ({
    linger: 0,
    sendTimeout: 1000,
    heartbeatInterval: 5000,
    heartbeatTimeout: 15000,
    heartbeatTimeToLive: 15000,
    handshakeInterval: 10000,
    connectTimeout: 5000,
    reconnectInterval: 100,
    reconnectMaxInterval: 5000,
    sendHighWaterMark: 1000,
    receiveHighWaterMark: 1000,
    maxMessageSize: 8 * 1024 * 1024,
    tcpKeepalive: 1,
    tcpKeepaliveIdle: KEEPALIVE,
    tcpKeepaliveInterval: KEEPALIVE,
    tcpKeepaliveCount: 100,
    context: getSharedContext(),
})

export interface SendLimits {
    maxPendingMessages?: number
    maxPendingBytes?: number
    maxQueueAgeMs?: number
}

const assertSecureEndpoint = (address: string, secured: boolean) => {
    if (!secured && !isLocalEndpoint(address) && process.env.ZMQ_ALLOW_INSECURE !== '1') {
        throw new Error('ZMQ_SECRET is required for non-loopback endpoints; ZMQ_ALLOW_INSECURE=1 is for trusted development only')
    }
}

abstract class BaseSocket<T extends Router | Dealer> extends EventEmitter {
    protected abstract socket: T
    protected active = true
    private looping = false
    private pendingMessages = 0
    private pendingBytes = 0
    private limits: Required<SendLimits>

    constructor(limits: SendLimits = {}) {
        super()
        this.limits = {
            maxPendingMessages: limits.maxPendingMessages ?? 1000,
            maxPendingBytes: limits.maxPendingBytes ?? 16 * 1024 * 1024,
            maxQueueAgeMs: limits.maxQueueAgeMs ?? 1000,
        }
        if (Object.values(this.limits).some(n => !Number.isSafeInteger(n) || n <= 0)) {
            throw new Error('Invalid ZMQ send limits')
        }
    }
    // Tail-chain serialises concurrent send() calls. zeromq v6 rejects any
    // send() while a previous one is in flight ("Socket is busy writing").
    // The pending count, bytes and age are bounded before native queueing.
    private sendTail: Promise<void> = Promise.resolve()

    // Drives the async receive loop; emits 'frames' with the raw Buffer[].
    protected startReceiveLoop() {
        if (this.looping) {
            return
        }
        this.looping = true
        void (async () => {
            // A receive error used to end the loop for good, leaving a socket that sends but
            // never hears again. Receive again while the socket is open.
            while (this.active) {
                try {
                    for await (const frames of this.socket) {
                        if (!this.active) {
                            break
                        }
                        this.emit('frames', frames)
                    }
                    return
                }
                catch (err: unknown) {
                    if (!this.active || this.socket.closed) {return}
                    log.error('Receive loop error, receiving again: %s', formatCaughtError(err) || err)
                    await new Promise(resolve => setTimeout(resolve, 100))
                }
            }
        })()
    }

    send(frames: Buffer[]): Promise<this> {
        if (!this.active) {return Promise.reject(new Error('ZMQ socket is closed'))}
        const bytes = frames.reduce((total, frame) => total + frame.length, 0)
        if (this.pendingMessages >= this.limits.maxPendingMessages ||
            this.pendingBytes + bytes > this.limits.maxPendingBytes) {
            return Promise.reject(new Error('ZMQ send queue capacity exceeded'))
        }
        this.pendingMessages++
        this.pendingBytes += bytes
        const queuedAt = performance.now()
        const next = this.sendTail.then(async () => {
            if (!this.active) {throw new Error('ZMQ socket is closed')}
            if (performance.now() - queuedAt >= this.limits.maxQueueAgeMs) {
                throw new Error('ZMQ send queue deadline exceeded')
            }
            await this.socket.send(frames)
        }).finally(() => {
            this.pendingMessages--
            this.pendingBytes -= bytes
        })
        this.sendTail = next.catch(() => {})
        return next.then(() => this)
    }

    // Drain any queued sends before closing. Useful when a 'close' handler
    // enqueues a final message that must be delivered before the socket shuts down.
    flush(): Promise<void> {
        return this.sendTail
    }

    async close() {
        this.active = false
        try {
            this.socket.close()
        }
        catch {
            // ignore
        }
        this.removeAllListeners()
    }
}

export interface RouterOptions extends SendLimits {
    // ZMQ_ROUTER_HANDOVER: accept a reconnecting peer that reuses an identity.
    handover?: boolean
    // ZMQ_ROUTER_MANDATORY: fail send() with EHOSTUNREACH for unknown peers
    // instead of silently dropping.
    mandatory?: boolean
    // Shared bus secret; enables CURVE. Defaults to ZMQ_SECRET.
    secret?: string
}

export class RouterSocket extends BaseSocket<Router> {
    protected socket: Router
    private keys: ReturnType<typeof curveKeys>

    constructor(options: RouterOptions = {}) {
        super(options)
        this.keys = curveKeys(options.secret ?? process.env.ZMQ_SECRET)
        this.socket = new Router({
            ...baseSocketOptions(),
            ...(this.keys && {
                curveServer: true,
                curveSecretKey: this.keys.server.secretKey,
                zapDomain: zapDomain(this.keys),
            }),
        })
        // Default to the resilient/diagnostic settings; callers may override.
        this.socket.handover = options.handover ?? true
        this.socket.mandatory = options.mandatory ?? true
    }

    async bind(address: string) {
        assertSecureEndpoint(address, !!this.keys)
        if (this.keys) {
            await allowCurveClient(this.socket.context, this.keys)
        }
        else if (!isLocalEndpoint(address)) {
            log.warn('ZMQ_SECRET is not set: anyone who reaches %s can talk to the bus', address)
        }
        await this.socket.bind(address)
        log.info('ROUTER bound on %s', address)
        this.startReceiveLoop()
        return this
    }
}

export interface DealerOptions extends SendLimits {
    // ZMQ_ROUTING_ID: stable identity so a ROUTER recognises this peer
    // deterministically across reconnects.
    routingId?: string
    // ZMQ_PROBE_ROUTER: send an empty message on connect so the ROUTER learns
    // the identity before the first application message.
    probeRouter?: boolean
    // Whether to run the receive loop (an app-side DEALER receives; a pure
    // sender may skip it).
    receive?: boolean
    // Shared bus secret; enables CURVE. Defaults to ZMQ_SECRET.
    secret?: string
}

export class DealerSocket extends BaseSocket<Dealer> {
    protected socket: Dealer
    private secured: boolean
    private watching = false

    constructor(options: DealerOptions = {}) {
        super(options)
        const keys = curveKeys(options.secret ?? process.env.ZMQ_SECRET)
        this.secured = !!keys
        this.socket = new Dealer({
            immediate: true,
            ...baseSocketOptions(),
            ...(options.routingId != null && {routingId: options.routingId}),
            ...(keys && {
                curveServerKey: keys.server.publicKey,
                curvePublicKey: keys.client.publicKey,
                curveSecretKey: keys.client.secretKey,
            }),
        })
        if (options.probeRouter != null) {
            this.socket.probeRouter = options.probeRouter
        }
        if (options.receive ?? true) {
            this.startReceiveLoop()
        }
    }

    connect(address: string) {
        assertSecureEndpoint(address, this.secured)
        this.socket.connect(address)
        log.verbose('DEALER connected to %s', address)
        return this
    }

    // Emit 'reconnect' every time the underlying socket (re)establishes a
    // connection AFTER the first one. ZMQ reconnects transparently, but the peer
    // ROUTER is a fresh process with an empty routing table, so any state we
    // previously pushed to it (ANNOUNCE, HELLO) has to be pushed again. Opt-in,
    // because it starts a second async loop over the socket's event observer.
    // Include the first observed connection when attaching after connect(): the
    // real initial event may already be gone, making this first event a reconnect.
    watchReconnect({includeInitial = false}: {includeInitial?: boolean} = {}) {
        if (this.watching) {return this}
        this.watching = true
        let seenFirst = includeInitial
        void (async () => {
            try {
                for await (const event of this.socket.events) {
                    if (!this.active) {
                        break
                    }
                    if (event.type !== 'connect') {
                        continue
                    }
                    if (!seenFirst) {
                        seenFirst = true
                        continue
                    }
                    this.emit('reconnect')
                }
            }
            catch (err: unknown) {
                if (this.active) {
                    log.error('Event loop error: %s', formatCaughtError(err) || err)
                }
            }
        })()
        return this
    }
}
