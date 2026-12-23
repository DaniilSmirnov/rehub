import syrup from '@devicefarmer/stf-syrup'
import {WebSocket, WebSocketServer} from 'ws'
import type {MessageType} from '@protobuf-ts/runtime'
import wireutil from '../../../../wire/util.js'
import loggerM from '../../../../util/logger.js'
import lifecycle from '../../../../util/lifecycle.js'
import transport from '../../../base-device/support/transport.js'
import router from '../../../base-device/support/router.js'
import group from '../../../base-device/plugins/group.js'
import info from '../info/index.js'
import VncSession from '../../support/session.js'
import {decode} from '../../../../util/jwtutil.js'
import {NoGroupError} from '../../../../util/grouputil.js'
import {TouchDownMessage, TouchMoveMessage, TouchUpMessage, TouchResetMessage,
    TypeMessage, KeyDownMessage, KeyUpMessage, SizeIosDevice} from '../../../../wire/wire.js'

const logger = loggerM.createLogger('vnc-device:stream')

export default syrup.serial()
    .dependency(transport)
    .dependency(router)
    .dependency(group)
    .dependency(info)
    .define(function(options: any, transport: any, router: any, group: any, info: any) {
        const wss = new WebSocketServer({port: options.screenPort})
        const viewers = new Set<WebSocket>()
        let session: any = null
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
            session.on('size', ({width, height}: {width: number, height: number}) => {
                Object.assign(info.display, {width, height})
                transport.send([
                    wireutil.global,
                    wireutil.pack(SizeIosDevice, {
                        id: options.serial, height, width, scale: 1, url: info.display.url
                    })
                ])
            })
            session.on('frame', (data: Buffer) => {
                for (const ws of viewers) {
                    // Drop stale frames for slow viewers rather than growing a queue.
                    if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 1024 * 1024) {
                        ws.send(data, (err?: Error) => {
                            if (err) {
                                ws.terminate()
                            }
                        })
                    }
                }
            })
            session.on('failure', (err: Error) => {
                logger.warn('VNC session ended for %s: %s', options.serial, err.message)
                for (const ws of viewers) {
                    ws.close(1011, 'VNC connection failed; reconnect to retry')
                }
                viewers.clear()
                session = null
            })
            session.start()
        }

        wss.on('connection', async(ws: WebSocket) => {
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
                const user = token && decode(token, options.secret)
                if (!user?.email) {
                    throw new Error('Authentication token required')
                }
                let owner
                try {
                    owner = await group.get()
                }
                catch (err) {
                    if (!(err instanceof NoGroupError)) {
                        throw err
                    }
                    // A screen may connect just before its group command arrives.
                    await new Promise(resolve => setTimeout(resolve, 1000))
                    owner = await group.get()
                }
                if (owner.email !== user.email) {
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
            catch (err: any) {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({type: 'auth_error', message: 'Authentication failed'}))
                    ws.close(1008, 'Authentication failed')
                }
                logger.warn('Screen connection rejected for %s: %s', options.serial, err?.message)
            }
        })

        // Register exactly once per provider, independent of viewer reconnects.
        const handlers = ([
            [TouchDownMessage, (message: any) => {
                if (!message.contact) {
                    session?.pointer(message.x, message.y, 1)
                }
            }],
            [TouchMoveMessage, (message: any) => {
                if (!message.contact) {
                    session?.pointer(message.x, message.y)
                }
            }],
            [TouchUpMessage, (message: any) => {
                if (!message.contact) {
                    session?.releasePointer()
                }
            }],
            [TouchResetMessage, () => session?.reset()],
            [TypeMessage, (message: any) => session?.type(message.text)],
            [KeyDownMessage, (message: any) => session?.key(message.key, true)],
            [KeyUpMessage, (message: any) => session?.key(message.key, false)]
        ] as Array<[MessageType<any>, (message: any) => void]>).map(([type, handler]) => {
            const listener = (_channel: unknown, message: any) => handler(message)
            router.on(type, listener)
            return [type, listener] as const
        })

        function close() {
            stopped = true
            group.removeListener('leave', revoke)
            for (const [type, handler] of handlers) {
                router.removeListener(type, handler)
            }
            for (const ws of wss.clients) {
                ws.terminate()
            }
            viewers.clear()
            stopSession()
            return new Promise<void>(resolve => wss.close(() => resolve()))
        }
        lifecycle.observe(close)
        lifecycle.observeFatal(close)
        wss.on('error', (err: Error) => {
            logger.error('VNC screen server failed: %s', err.message)
            lifecycle.fatal(err)
        })
        return {close}
    })
