import {EventEmitter} from 'node:events'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {encode} from '../../../../../lib/util/jwtutil.js'

vi.mock('../../../../../lib/units/device/support/adb.js', () => ({default: {consume() {}}}))
vi.mock('../../../../../lib/units/base-device/support/router.js', () => ({default: {consume() {}}}))
vi.mock('../../../../../lib/units/device/resources/minicap.js', () => ({default: {consume() {}}}))
vi.mock('../../../../../lib/units/device/resources/scrcpy.js', () => ({default: {consume() {}}}))
vi.mock('../../../../../lib/units/device/plugins/util/display.js', () => ({default: {consume() {}}}))
vi.mock('../../../../../lib/units/device/plugins/screen/options.js', () => ({default: {consume() {}}}))
vi.mock('../../../../../lib/units/device/plugins/group.js', () => ({default: {consume() {}}}))
const {servers} = vi.hoisted(() => ({servers: [] as any[]}))
vi.mock('ws', async() => {
    const {EventEmitter} = await import('node:events')
    class WebSocketServer extends EventEmitter {
        close = vi.fn()
        clients = new Set()
        constructor() {
            super()
            servers.push(this)
            queueMicrotask(() => this.emit('listening'))
        }
    }
    return {WebSocketServer, WebSocket: {CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3}}
})
const shutdown: Array<() => unknown> = []
vi.mock('../../../../../lib/util/lifecycle.js', () => ({
    default: {observe: (fn: () => unknown) => shutdown.push(fn), fatal: vi.fn()}
}))
const stream = (await import('../../../../../lib/units/device/plugins/screen/stream.js')).default

const setup = async() => {
    const capture = Object.assign(new EventEmitter(), {stop: vi.fn()})
    const resource = {available: true, startAudio: vi.fn(async() => capture)}
    const group = Object.assign(new EventEmitter(), {
        get: async() => {}, lease: () => ({email: 'owner@example.test', usage: 'automation'})
    })
    await stream.invoke(
        {serial: 'serial', secret: 'secret', screenGrabber: 'minicap-apk', screenFrameRate: 20, screenJpegQuality: 80, scrcpyBitRate: 4_000_000}, {},
        {on() {}}, {}, resource, Object.assign(new EventEmitter(), {properties: {width: 1080, height: 1920}}),
        {publicPort: 0}, group
    )
    const connect = async(payload: object, valid = true) => {
        const token = encode({payload, secret: valid ? 'secret' : 'wrong'})
        const ws = Object.assign(new EventEmitter(), {
            protocol: `access_token.${token}`, readyState: 1, send: vi.fn(), close: vi.fn(), bufferedAmount: 0
        })
        await servers.at(-1).listeners('connection')[0](ws, {url: '/?audio=1', socket: {remoteAddress: 'local'}})
        return ws
    }
    return {resource, capture, group, connect}
}

afterEach(() => { for (const fn of shutdown.splice(0)) fn() })

describe('audio websocket access', () => {
    it('starts capture only for the lease owner and revokes it on lease changes', async() => {
        const {connect, resource, capture, group} = await setup()
        const ws = await connect({email: 'owner@example.test'})
        expect(resource.startAudio).toHaveBeenCalledTimes(1)
        group.emit('leave')
        expect(ws.close).toHaveBeenCalledWith(1008, 'Device session ended')
        expect(capture.stop).toHaveBeenCalled()
    })

    it('denies watch tokens, other users and invalid signatures without starting capture', async() => {
        const {connect, resource} = await setup()
        for (const [payload, valid] of [
            [{email: 'viewer@example.test', watch: 'serial'}, true],
            [{email: 'other@example.test'}, true],
            [{email: 'owner@example.test'}, false]
        ] as const) {
            const ws = await connect(payload, valid)
            expect(ws.close.mock.calls[0][0]).toBe(1008)
        }
        expect(resource.startAudio).not.toHaveBeenCalled()
    })
})
