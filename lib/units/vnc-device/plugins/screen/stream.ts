import {requireOptions} from '../../../../types/device-options.js'
import {errorMessage as formatCaughtError} from '../../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import {WebSocket, WebSocketServer} from 'ws'
import { NoGroupError } from '../../../../util/grouputil.js'
import { decode } from '../../../../util/jwtutil.js'
import {createTokenLiveness} from '../../../../util/token-liveness.js'
import lifecycle from '../../../../util/lifecycle.js'
import loggerM from '../../../../util/logger.js'
import wireutil from '../../../../wire/util.js'
import {
KeyDownMessage,KeyUpMessage,SizeIosDevice,
TouchDownMessage,TouchMoveMessage,
TouchResetMessage,
TouchUpMessage,
TypeMessage
} from '../../../../wire/wire.js'
import router from '../../../base-device/support/router.js'
import transport from '../../../base-device/support/transport.js'
import VncSession from '../../support/session.js'
import group from '../../../base-device/plugins/group.js'
import info from '../info/index.js'

const logger = loggerM.createLogger('vnc-device:stream')

export default syrup.serial()
    .dependency(transport)
    .dependency(router)
    .dependency(group)
    .dependency(info)
    .define(function(rawOptions, transport, router, group, info) {
        requireOptions(rawOptions, ['deviceUrl', 'secret'])
        const options = rawOptions
        const wss = new WebSocketServer({port: options.screenPort})
        const viewers = new Set<WebSocket>()
        let session: VncSession | null = null
        let stopped = false

        function stopSession() {
            session?.close()
            session = null
        }

        function revoke() {
            for (const ws of viewers) {
                ws.close(1008, 'Device ownership ended')
            }
            viewers.clear()
            stopSession()
        }
        group.on('leave', revoke)

        function startSession() {
            session = new VncSession(options)
            session.on('size', ({width, height}) => {
                Object.assign(info.display, {width, height})
                transport.send([
                    wireutil.global,
                    wireutil.pack(SizeIosDevice, {
                        id: options.serial, height, width, scale: 1, url: info.display.url
                    })
                ])
            })
            session.on('frame', data => {
                for (const ws of viewers) {
                    // Drop stale frames for slow viewers rather than growing a queue.
                    if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 1024 * 1024) {
                        ws.send(data, err => {
                            if (err) {
                                ws.terminate()
                            }
                        })
                    }
                }
            })
            session.on('failure', err => {
                logger.warn('VNC session ended for %s: %s', options.serial, err.message)
                for (const ws of viewers) {
                    ws.close(1011, 'VNC connection failed; reconnect to retry')
                }
                viewers.clear()
                session = null
            })
            session.start()
        }

        const tokenIsLive = createTokenLiveness(options.storageUrl)
        wss.on('connection', async ws => {
            let alive = true
            ws.on('pong', () => {
                alive = true
            })
            const ping = setInterval(() => {
                if (!alive) {
                    ws.terminate()
                    return
                }
                alive = false
                ws.ping()
            }, options.screenPingInterval ?? 30000)
            ws.on('error', () => ws.terminate())
            ws.on('close', () => {
                clearInterval(ping)
                if (viewers.has(ws)) {
                    session?.reset()
                }
                viewers.delete(ws)
                if (!viewers.size) {
                    stopSession()
                }
            })
            try {
                const prefix = 'access_token.'
                const token = ws.protocol.startsWith(prefix) && ws.protocol.slice(prefix.length)
                const user = typeof token === 'string' ? decode(token, options.secret) : null
                if (!user?.email || !await tokenIsLive(String(token), options.secret)) {
                    throw new Error('Authentication token required')
                }
                let owner
                try {
                    owner = await group.get()
                }
                catch (err: unknown) {
                    if (!(err instanceof NoGroupError)) {
                        throw err
                    }
                    // A screen may connect just before its group command arrives.
                    await new Promise(resolve => setTimeout(resolve, 1000))
                    owner = await group.get()
                }
                if (owner?.email !== user.email) {
                    throw new Error('Device used by another user')
                }
                if (stopped || ws.readyState !== WebSocket.OPEN) {
                    return
                }
                viewers.add(ws)
                ws.send(JSON.stringify({type: 'auth_success', message: 'Authentication successful'}))
                if (!session) {
                    startSession()
                }
                else if (session.ready) {
                    session.client.requestUpdate(false, 0, 0,
                        session.framebuffer.width, session.framebuffer.height)
                }
            }
            catch (err: unknown) {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({type: 'auth_error', message: 'Authentication failed'}))
                    ws.close(1008, 'Authentication failed')
                }
                logger.warn('Screen connection rejected for %s: %s', options.serial, formatCaughtError(err))
            }
        })

        // Register exactly once per provider, independent of viewer reconnects.
        const register = <T extends object>(type: import('@protobuf-ts/runtime').MessageType<T>, handler: (message: T) => void) => {
            const listener = (_channel: string, message: T) => handler(message)
            router.on(type, listener)
            return () => router.removeListener(type, listener)
        }
        const handlers = [
            register(TouchDownMessage, message => {
                if (!message.contact) {
                    session?.pointer(message.x, message.y, 1)
                }
            }),
            register(TouchMoveMessage, message => {
                if (!message.contact) {
                    session?.pointer(message.x, message.y)
                }
            }),
            register(TouchUpMessage, message => {
                if (!message.contact) {
                    session?.releasePointer()
                }
            }),
            register(TouchResetMessage, () => session?.reset()),
            register(TypeMessage, message => session?.type(message.text)),
            register(KeyDownMessage, message => session?.key(message.key, true)),
            register(KeyUpMessage, message => session?.key(message.key, false))
        ]

        function close() {
            stopped = true
            group.removeListener('leave', revoke)
            for (const unregister of handlers) {unregister()}
            for (const ws of wss.clients) {
                ws.terminate()
            }
            viewers.clear()
            stopSession()
            return new Promise(resolve => wss.close(resolve))
        }
        lifecycle.observe(close)
        lifecycle.observeFatal(close)
        wss.on('error', err => {
            logger.error('VNC screen server failed: %s', err.message)
            lifecycle.fatal(err)
        })
        return {close}
    })
