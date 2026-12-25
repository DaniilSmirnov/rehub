import {EventEmitter} from 'node:events'
import {afterEach, describe, expect, it, vi, type Mock} from 'vitest'
import {encode} from '../../../../lib/util/jwtutil.js'
import {TouchUpMessage} from '../../../../lib/wire/wire.js'

vi.mock('../../../../lib/units/base-device/support/transport.js', () => ({default: {consume() {}}}))
vi.mock('../../../../lib/units/base-device/support/router.js', () => ({default: {consume() {}}}))
vi.mock('../../../../lib/units/vnc-device/plugins/info/index.js', () => ({default: {consume() {}}}))
vi.mock('../../../../lib/units/base-device/plugins/group.js', () => ({default: {consume() {}}}))
/** A viewer's WebSocket, as the screen server sees it. */
type FakeViewer = EventEmitter & {
    protocol: string
    readyState: number
    bufferedAmount: number
    send: Mock
    close: Mock
    terminate: Mock
    ping: Mock
}
interface FakeServer extends EventEmitter {
    clients: Set<FakeViewer>
}
interface FakeSession extends EventEmitter {
    start: Mock
    close: Mock
    reset: Mock
    releasePointer: Mock
}
type RouterHandler = (channel: string, message: object) => void

const {servers, sessions, shutdown} = vi.hoisted(() => ({
    servers: [] as FakeServer[],
    sessions: [] as FakeSession[],
    shutdown: [] as Array<() => unknown>,
}))
vi.mock('ws', async() => {
    const {EventEmitter} = await import('node:events')
    class Server extends EventEmitter {
        clients = new Set<FakeViewer>()
        close = vi.fn((callback: () => void) => callback())
        constructor() { super(); servers.push(this) }
    }
    return {WebSocketServer: Server, WebSocket: {OPEN: 1}}
})
vi.mock('../../../../lib/util/lifecycle.js', () => ({
    default: {observe: (fn: () => unknown) => shutdown.push(fn), observeFatal: vi.fn(), fatal: vi.fn()}
}))
vi.mock('../../../../lib/units/vnc-device/support/session.js', async() => {
    const {EventEmitter} = await import('node:events')
    class Session extends EventEmitter {
        start = vi.fn()
        close = vi.fn()
        reset = vi.fn()
        releasePointer = vi.fn()
        constructor() { super(); sessions.push(this) }
    }
    return {default: Session}
})
const stream = (await import('../../../../lib/units/vnc-device/plugins/screen/stream.js')).default

afterEach(async() => {
    for (const server of servers) {
        for (const ws of server.clients) ws.emit('close')
    }
    for (const close of shutdown.splice(0)) await close()
    sessions.length = servers.length = 0
})

async function setup() {
    const group = Object.assign(new EventEmitter(), {get: vi.fn(async() => ({email: 'owner@test'}))})
    const router = {on: vi.fn<(type: unknown, handler: RouterHandler) => void>(), removeListener: vi.fn()}
    await stream.invoke({serial: 'vnc', secret: 'secret', deviceUrl: 'vnc://localhost:5900'}, {send: vi.fn()}, router, group, {display: {url: 'ws://screen'}})
    const started = servers.at(-1)
    if (!started) {
        throw new Error('the plugin did not start a screen server')
    }
    const server: FakeServer = started
    async function connect(email = 'owner@test', secret = 'secret', protocol?: string) {
        const ws: FakeViewer = Object.assign(new EventEmitter(), {
            protocol: protocol ?? `access_token.${encode({payload: {email}, secret})}`,
            readyState: 1, bufferedAmount: 0, send: vi.fn(), close: vi.fn(), terminate: vi.fn(), ping: vi.fn()
        })
        server.clients.add(ws)
        await server.listeners('connection')[0](ws)
        return ws
    }
    /** The handler the plugin registered on the router for messages of `type`. */
    function handlerFor(type: unknown): RouterHandler {
        const handler = router.on.mock.calls.find(([registered]) => registered === type)?.[1]
        if (!handler) {
            throw new Error('no handler is registered for this message')
        }
        return handler
    }
    return {group, router, connect, handlerFor}
}

describe('VNC screen lifecycle', () => {
    it('never opens VNC for invalid signatures, protocols or another owner', async() => {
        const {connect} = await setup()
        for (const ws of [await connect('other@test'), await connect('owner@test', 'wrong'),
            await connect('owner@test', 'secret', 'unrelated')]) {
            expect(ws.close).toHaveBeenCalledWith(1008, 'Authentication failed')
        }
        expect(sessions).toHaveLength(0)
    })
    it('shares one VNC connection and installs command handlers only once', async() => {
        const {connect, router, handlerFor} = await setup()
        const first = await connect()
        const second = await connect()
        expect(sessions).toHaveLength(1)
        expect(router.on).toHaveBeenCalledTimes(7)
        const session = sessions[0]
        session.emit('frame', Buffer.from('jpeg'))
        expect(first.send).toHaveBeenCalledWith(Buffer.from('jpeg'), expect.any(Function))
        expect(second.send).toHaveBeenCalledWith(Buffer.from('jpeg'), expect.any(Function))
        const up = handlerFor(TouchUpMessage)
        up('channel', {seq: 1, contact: 0})
        expect(session.releasePointer).toHaveBeenCalledOnce()
        first.emit('close')
        expect(session.close).not.toHaveBeenCalled()
        second.emit('close')
        expect(session.close).toHaveBeenCalledOnce()
        await connect()
        expect(sessions).toHaveLength(2)
        expect(router.on).toHaveBeenCalledTimes(7)
    })
    it('revokes viewers and closes VNC on ownership release', async() => {
        const {connect, group} = await setup()
        const ws = await connect()
        group.emit('leave')
        expect(ws.close).toHaveBeenCalledWith(1008, 'Device ownership ended')
        expect(sessions[0].close).toHaveBeenCalledOnce()
    })
    it('drops frames for a slow viewer and allows reconnect after VNC failure', async() => {
        const {connect} = await setup()
        const ws = await connect()
        ws.bufferedAmount = 2 * 1024 * 1024
        const calls = ws.send.mock.calls.length
        sessions[0].emit('frame', Buffer.from('jpeg'))
        expect(ws.send).toHaveBeenCalledTimes(calls)
        sessions[0].emit('failure', new Error('Disconnected'))
        expect(ws.close.mock.calls[0][0]).toBe(1011)
        await connect()
        expect(sessions).toHaveLength(2)
    })
})
