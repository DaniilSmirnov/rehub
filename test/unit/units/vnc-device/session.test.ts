import {afterEach, describe, expect, it, vi} from 'vitest'
import net from 'node:net'
import {once} from 'node:events'
import jpeg from 'jpeg-js'
import Framebuffer from '../../../../lib/units/vnc-device/support/framebuffer.js'
import VncSession, {encodeFrame} from '../../../../lib/units/vnc-device/support/session.js'
import keyCode, {characterKeysym} from '../../../../lib/units/vnc-device/plugins/util.js'
import type {RfbClient} from '../../../../lib/units/vnc-device/support/rfb-client.js'
import {partial} from '../../support/partial.js'

type SessionOptions = ConstructorParameters<typeof VncSession>[0]

const cleanup: Array<() => unknown> = []
afterEach(async() => {
    for (const fn of cleanup.splice(0).reverse()) {
        await fn()
    }
})

async function server(handler: (socket: net.Socket) => void) {
    const sockets = new Set<net.Socket>()
    const instance = net.createServer(socket => {
        sockets.add(socket)
        handler(socket)
    })
    instance.listen(0, '127.0.0.1')
    await once(instance, 'listening')
    cleanup.push(() => {
        for (const socket of sockets) socket.destroy()
        return new Promise<void>(resolve => instance.close(() => resolve()))
    })
    return (instance.address() as net.AddressInfo).port
}

function session(port: number, extra: Partial<SessionOptions> = {}) {
    const instance = new VncSession({deviceUrl: '127.0.0.1', vncPort: port,
        vncConnectTimeout: 1000, vncMaxFps: 60, ...extra})
    cleanup.push(() => instance.close())
    return instance
}

function serverInit(width = 3, height = 2) {
    const buf = Buffer.alloc(28)
    buf.writeUInt16BE(width, 0)
    buf.writeUInt16BE(height, 2)
    // Server offers RGB565; the client must request its own pixel format.
    buf.set([16, 16, 0, 1], 4)
    buf.writeUInt16BE(31, 8)
    buf.writeUInt16BE(63, 10)
    buf.writeUInt16BE(31, 12)
    buf.set([11, 5, 0], 14)
    buf.writeUInt32BE(4, 20)
    buf.write('test', 24)
    return buf
}

/** Stands in for the RFB connection, recording the input events the session sends. */
function fakeClient(s: VncSession) {
    const client = {
        keyEvent: vi.fn<(code: number, down: number) => void>(),
        pointerEvent: vi.fn<(x: number, y: number, buttons: number) => void>(),
    }
    s.client = partial<RfbClient>(client)
    return client
}

function rawUpdate() {
    const buf = Buffer.alloc(16 + 3 * 2 * 4)
    buf.writeUInt16BE(1, 2)
    buf.writeUInt16BE(3, 8)
    buf.writeUInt16BE(2, 10)
    for (let i = 16; i < buf.length; i += 4) buf[i + 2] = 255
    return buf
}

function handshake(socket: net.Socket, received: Buffer[]) {
    let stage = 0
    let buffer = Buffer.alloc(0)
    socket.write('RFB 003.008\n')
    socket.on('data', (data: Buffer) => {
        buffer = Buffer.concat([buffer, data])
        while (true) {
            if (stage === 0 && buffer.length >= 12) {
                buffer = buffer.subarray(12)
                socket.write(Buffer.from([1, 1]))
                stage++
            }
            else if (stage === 1 && buffer.length >= 1) {
                expect(buffer[0]).toBe(1)
                buffer = buffer.subarray(1)
                socket.write(Buffer.alloc(4))
                stage++
            }
            else if (stage === 2 && buffer.length >= 1) {
                expect(buffer[0]).toBe(1) // Shared desktop.
                buffer = buffer.subarray(1)
                socket.write(serverInit())
                stage++
            }
            else if (stage === 3 && buffer.length >= 46) {
                received.push(Buffer.from(buffer))
                buffer = Buffer.alloc(0)
                socket.write(rawUpdate())
                stage++
            }
            else {
                if (stage === 4 && buffer.length) {
                    received.push(Buffer.from(buffer))
                    buffer = Buffer.alloc(0)
                }
                break
            }
        }
    })
}

describe('VNC framebuffer', () => {
    it('composes partial BGRX rectangles into the full screen, row by row', () => {
        const fb = new Framebuffer(3, 2)
        fb.apply({x: 1, y: 0, width: 2, height: 2, encoding: 0,
            data: Buffer.from([10, 20, 30, 0, 11, 21, 31, 0, 12, 22, 32, 0, 13, 23, 33, 0])})
        expect([...fb.data.subarray(4, 12)]).toEqual([10, 20, 30, 0, 11, 21, 31, 0])
        expect([...fb.data.subarray(16, 24)]).toEqual([12, 22, 32, 0, 13, 23, 33, 0])
        expect([...fb.data.subarray(0, 4)]).toEqual([0, 0, 0, 0])
    })
    it('copies overlapping rectangles using the original pixels', () => {
        const fb = new Framebuffer(1, 3)
        fb.apply({x: 0, y: 0, width: 1, height: 3, encoding: 0,
            data: Buffer.from([1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0])})
        fb.apply({x: 0, y: 1, width: 1, height: 2, encoding: 1, src: {x: 0, y: 0}})
        expect([fb.data[0], fb.data[4], fb.data[8]]).toEqual([1, 1, 2])
    })
    it('encodes BGRX as a JPEG with the right colours', () => {
        const fb = new Framebuffer(16, 16)
        // Blue on the left half, red on the right
        for (let row = 0; row < 16; row++) {
            fb.apply({x: 0, y: row, width: 8, height: 1, encoding: 0, data: Buffer.alloc(32).fill(Buffer.from([255, 0, 0, 0]))})
            fb.apply({x: 8, y: row, width: 8, height: 1, encoding: 0, data: Buffer.alloc(32).fill(Buffer.from([0, 0, 255, 0]))})
        }
        const image = jpeg.decode(encodeFrame(fb, 90))
        expect([image.width, image.height]).toEqual([16, 16])
        const pixel = (x: number) => [...image.data.subarray(x * 4, x * 4 + 3)]
        expect(pixel(1)[2]).toBeGreaterThan(200)
        expect(pixel(1)[0]).toBeLessThan(60)
        expect(pixel(14)[0]).toBeGreaterThan(200)
        expect(pixel(14)[2]).toBeLessThan(60)
    })
    it('rejects invalid sizes, bounds and truncated pixel data', () => {
        expect(() => new Framebuffer(65535, 65535)).toThrow()
        const fb = new Framebuffer(2, 2)
        expect(() => fb.apply({x: 2, y: 0, width: 1, height: 1, encoding: 0})).toThrow()
        expect(() => fb.apply({x: 0, y: 0, width: 1, height: 1,
            encoding: 0, data: Buffer.alloc(3)})).toThrow()
    })
})

describe('VNC input', () => {
    it.each([['del', 0xff08], ['forward_del', 0xffff], ['page_up', 0xff55],
        ['move_home', 0xff50], ['ctrl_left', 0xffe3], ['meta_left', 0xffeb],
        ['caps_lock', 0xffe5], ['f12', 0xffc9], ['a', 97], ['unknown', null]])(
        'maps DeviceHub key %s', (key, code) => expect(keyCode(key)).toBe(code))
    it('types all Unicode code points, newlines and tabs', () => {
        const s = session(5900)
        const client = fakeClient(s)
        s.ready = true
        s.type('AЯ😀\n\t')
        expect(client.keyEvent.mock.calls.filter(([, down]) => down).map(([code]) => code))
            .toEqual([65, 0x0100042f, 0x0101f600, 0xff0d, 0xff09])
        expect(characterKeysym('é')).toBe(233)
    })
    it('maps landscape coordinates, drags, releases and resets held keys', () => {
        const s = session(5900)
        const client = fakeClient(s)
        s.framebuffer = new Framebuffer(800, 600)
        s.ready = true
        s.pointer(1, 0.5, 1)
        s.pointer(-1, 2)
        s.releasePointer()
        expect(client.pointerEvent.mock.calls).toEqual([[799, 300, 1], [0, 599, 1], [0, 599, 0]])
        s.key('ctrl_left', true)
        s.reset()
        expect(client.keyEvent.mock.calls).toEqual([[0xffe3, 1], [0xffe3, 0]])
    })
})

describe('RFB connection', () => {
    it('negotiates an arbitrary port and pixel format and streams a full JPEG', async() => {
        const received: Buffer[] = []
        const port = await server(socket => handshake(socket, received))
        const s = session(port)
        const frame = once(s, 'frame')
        s.start()
        const [data] = await frame
        const image = jpeg.decode(data)
        expect([image.width, image.height]).toEqual([3, 2])
        expect(image.data[0]).toBeGreaterThan(240)
        const setup = received[0]
        expect([...setup.subarray(4, 8)]).toEqual([32, 24, 0, 1])
        expect(setup.readUInt16BE(22)).toBe(3) // Raw, CopyRect, DesktopSize.
        expect(s.ready).toBe(true)
    })
    it('contains unsupported authentication errors without an uncaught exception', async() => {
        const port = await server(socket => {
            socket.write('RFB 003.008\n')
            socket.once('data', () => socket.write(Buffer.from([1, 19])))
        })
        const s = session(port)
        const failure = once(s, 'failure')
        s.start()
        expect((await failure)[0].message).toMatch(/security/)
        expect(s.closed).toBe(true)
    })
    it('times out a silent server and allows idempotent cleanup', async() => {
        const port = await server(() => {})
        const s = session(port, {vncConnectTimeout: 20})
        const failure = once(s, 'failure')
        s.start()
        expect((await failure)[0].message).toMatch(/timed out/)
        s.close()
        expect(s.socket.destroyed).toBe(true)
    })
    it('reports remote disconnects', async() => {
        const port = await server(socket => socket.end())
        const s = session(port)
        const failure = once(s, 'failure')
        s.start()
        expect((await failure)[0].message).toMatch(/closed/)
    })
})

describe('older RFB versions', () => {
    it.each(['003.003', '003.007'])('negotiates %s with None security', async version => {
        let reply: string | undefined
        const port = await server(socket => {
            let stage = 0
            let buffer = Buffer.alloc(0)
            socket.write(`RFB ${version}\n`)
            socket.on('data', (data: Buffer) => {
                buffer = Buffer.concat([buffer, data])
                if (stage === 0 && buffer.length >= 12) {
                    reply = buffer.subarray(0, 12).toString()
                    buffer = buffer.subarray(12)
                    socket.write(Buffer.from(version === '003.003' ? [0, 0, 0, 1] : [1, 1]))
                    stage = version === '003.003' ? 2 : 1
                }
                if (stage === 1 && buffer.length >= 1) {
                    buffer = buffer.subarray(1)
                    stage = 2 // No SecurityResult in 3.7 with None.
                }
                if (stage === 2 && buffer.length >= 1) {
                    buffer = buffer.subarray(1)
                    socket.write(serverInit())
                    stage = 3
                }
            })
        })
        const s = session(port)
        const size = once(s, 'size')
        s.start()
        expect((await size)[0]).toEqual({width: 3, height: 2})
        expect(reply).toBe(`RFB ${version}\n`)
    })
})

describe('VNC authentication and resize', () => {
    it('answers a VNC password challenge and reports authentication failure', async() => {
        let response: Buffer | undefined
        const port = await server(socket => {
            let buffer = Buffer.alloc(0)
            let stage = 0
            socket.write('RFB 003.008\n')
            socket.on('data', (data: Buffer) => {
                buffer = Buffer.concat([buffer, data])
                if (stage === 0 && buffer.length >= 12) {
                    buffer = buffer.subarray(12)
                    socket.write(Buffer.from([1, 2]))
                    stage = 1
                }
                if (stage === 1 && buffer.length >= 1) {
                    expect(buffer[0]).toBe(2)
                    buffer = buffer.subarray(1)
                    socket.write(Buffer.alloc(16, 7))
                    stage = 2
                }
                if (stage === 2 && buffer.length >= 16) {
                    response = buffer.subarray(0, 16)
                    const failure = Buffer.alloc(8)
                    failure.writeUInt32BE(1)
                    failure.writeUInt32BE(6, 4)
                    socket.write(Buffer.concat([failure, Buffer.from('denied')]))
                    stage = 3
                }
            })
        })
        const s = session(port, {devicePassword: 'secret'})
        const failed = once(s, 'failure')
        s.start()
        expect((await failed)[0].message).toBe('denied')
        expect(response).toHaveLength(16)
        expect(response?.equals(Buffer.alloc(16))).toBe(false)
    })
    it('reallocates the framebuffer and publishes changed dimensions', async() => {
        const received: Buffer[] = []
        const port = await server(socket => handshake(socket, received))
        const s = session(port)
        const first = once(s, 'frame')
        s.start()
        await first
        const changed = once(s, 'size')
        const rect = Buffer.from([0, 0, 0, 1, 0, 0, 0, 0, 0, 4, 0, 3, 255, 255, 255, 33])
        // Deliver the server's DesktopSize update through the real parser.
        s.socket.emit('data', rect)
        expect((await changed)[0]).toEqual({width: 4, height: 3})
        expect(s.framebuffer.data.length).toBe(4 * 3 * 4)
    })
})
