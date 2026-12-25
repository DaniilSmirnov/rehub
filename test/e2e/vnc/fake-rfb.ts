import net from 'node:net'
import http from 'node:http'

// Deterministic RFB endpoint for the full DeviceHub E2E stack. The bridge,
// processor, MongoDB, API, command WebSocket and browser UI remain real.
const rfbPort = Number(process.env.VNC_FIXTURE_PORT || 5905)
const controlPort = Number(process.env.VNC_FIXTURE_CONTROL_PORT || 5911)
const host = process.env.VNC_FIXTURE_HOST || '127.0.0.1'

interface Client {
    socket: net.Socket
    stage: 'version' | 'security' | 'shared' | 'messages'
    buffer: Buffer
    revision: number
    requested: boolean
}

// A rectangle to send again after a paint, or the whole screen with its new size
type Update = {resize: true} | {x: number, y: number, width: number, height: number}

export type FixtureEvent =
    | {type: 'key', down: boolean, code: number}
    | {type: 'pointer', buttons: number, x: number, y: number}

/** What /state (and every control request) answers */
export interface FixtureState {
    width: number
    height: number
    connections: number
    active: number
    events: FixtureEvent[]
}

const clients = new Set<Client>()
const sockets = new Set<net.Socket>()
let connections = 0
let events: FixtureEvent[] = []
let width = 0
let height = 0
let pixels = Buffer.alloc(0)
let revision = 0

function reset() {
    width = 320
    height = 180
    pixels = Buffer.alloc(width * height * 4)
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            pixels[(y * width + x) * 4 + (x < width / 2 ? 2 : 1)] = 220
        }
    }
    revision++
    events = []
}
reset()

function init() {
    const title = Buffer.from('DeviceHub VNC E2E')
    const data = Buffer.alloc(24)
    data.writeUInt16BE(width, 0)
    data.writeUInt16BE(height, 2)
    data.set([32, 24, 0, 1], 4)
    for (const offset of [8, 10, 12]) data.writeUInt16BE(255, offset)
    data.set([16, 8, 0], 14)
    data.writeUInt32BE(title.length, 20)
    return Buffer.concat([data, title])
}

function rect(x: number, y: number, w: number, h: number, encoding = 0): Buffer {
    const data = Buffer.alloc(12)
    data.writeUInt16BE(x, 0)
    data.writeUInt16BE(y, 2)
    data.writeUInt16BE(w, 4)
    data.writeUInt16BE(h, 6)
    data.writeInt32BE(encoding, 8)
    return data
}

function send(client: Client, update?: Update) {
    if (!client.requested || client.socket.destroyed) return
    const resize = update !== undefined && 'resize' in update
    const header = Buffer.from([0, 0, 0, resize ? 2 : 1])
    const rectangles: Buffer[] = []
    if (resize) rectangles.push(rect(0, 0, width, height, -223))
    if (update && !('resize' in update)) {
        const {x, y, width: w, height: h} = update
        const data = Buffer.alloc(w * h * 4)
        for (let row = 0; row < h; row++) {
            const offset = ((y + row) * width + x) * 4
            pixels.copy(data, row * w * 4, offset, offset + w * 4)
        }
        rectangles.push(rect(x, y, w, h), data)
    }
    else rectangles.push(rect(0, 0, width, height), pixels)
    client.socket.write(Buffer.concat([header, ...rectangles]))
    client.revision = revision
    client.requested = false
}

function record(event: FixtureEvent) {
    events.push(event)
    if (events.length > 1000) events.shift()
}

const rfb = net.createServer(socket => {
    sockets.add(socket)
    const client: Client = {socket, stage: 'version', buffer: Buffer.alloc(0), revision: -1, requested: false}
    socket.write('RFB 003.008\n')
    socket.on('error', () => {})
    socket.on('close', () => { clients.delete(client); sockets.delete(socket) })
    socket.on('data', chunk => {
        client.buffer = Buffer.concat([client.buffer, chunk])
        const take = (size: number) => {
            const result = client.buffer.subarray(0, size)
            client.buffer = client.buffer.subarray(size)
            return result
        }
        while (client.buffer.length) {
            if (client.stage === 'version') {
                if (client.buffer.length < 12) return
                take(12)
                socket.write(Buffer.from([1, 1]))
                client.stage = 'security'
            }
            else if (client.stage === 'security') {
                take(1)
                socket.write(Buffer.alloc(4))
                client.stage = 'shared'
            }
            else if (client.stage === 'shared') {
                take(1)
                clients.add(client)
                connections++
                socket.write(init())
                client.stage = 'messages'
            }
            else {
                const type = client.buffer[0]
                // Fixed lengths of the client messages; SetEncodings (2) and ClientCutText (6) carry their own
                let length: number | undefined = ({0: 20, 3: 10, 4: 8, 5: 6} as Record<number, number>)[type]
                if (type === 2) {
                    if (client.buffer.length < 4) return
                    length = 4 + client.buffer.readUInt16BE(2) * 4
                }
                if (type === 6) {
                    if (client.buffer.length < 8) return
                    length = 8 + client.buffer.readUInt32BE(4)
                }
                if (!length) { socket.destroy(); return }
                if (client.buffer.length < length) return
                const message = take(length)
                if (type === 3) {
                    client.requested = true
                    if (!message[1] || client.revision !== revision) send(client)
                }
                if (type === 4) record({type: 'key', down: !!message[1], code: message.readUInt32BE(4)})
                if (type === 5) record({type: 'pointer', buttons: message[1], x: message.readUInt16BE(2), y: message.readUInt16BE(4)})
            }
        }
    })
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const isInteger = (value: unknown): value is number => Number.isInteger(value)

function paintRequest(input: unknown) {
    if (!isRecord(input)) throw new Error('Invalid paint rectangle')
    const {x, y, width: w, height: h, color} = input
    if (!isInteger(x) || !isInteger(y) || !isInteger(w) || !isInteger(h) || x < 0 || y < 0 || w < 1 || h < 1 ||
        x + w > width || y + h > height || !Array.isArray(color) || color.length !== 3 || !color.every(isInteger)) {
        throw new Error('Invalid paint rectangle')
    }
    return {x, y, width: w, height: h, color: color as [number, number, number]}
}

function resizeRequest(input: unknown) {
    const valid = (value: unknown): value is number => isInteger(value) && value > 0 && value <= 2048
    if (!isRecord(input) || !valid(input.width) || !valid(input.height)) throw new Error('Invalid size')
    return {width: input.width, height: input.height}
}

const control = http.createServer(async(req, res) => {
    try {
        let body = ''
        for await (const chunk of req) {
            body += chunk
            if (body.length > 4096) throw new Error('Request too large')
        }
        const input: unknown = body ? JSON.parse(body) : {}
        if (req.method === 'POST') {
            if (req.url === '/disconnect') for (const socket of sockets) socket.destroy()
            else if (req.url === '/reset') {
                reset()
                for (const client of clients) send(client, {resize: true})
            }
            else if (req.url === '/paint') {
                const {x, y, width: w, height: h, color} = paintRequest(input)
                for (let row = y; row < y + h; row++) {
                    for (let col = x; col < x + w; col++) {
                        const offset = (row * width + col) * 4
                        pixels.set([color[2], color[1], color[0], 0], offset)
                    }
                }
                revision++
                for (const client of clients) send(client, {x, y, width: w, height: h})
            }
            else if (req.url === '/resize') {
                const size = resizeRequest(input)
                width = size.width
                height = size.height
                pixels = Buffer.alloc(width * height * 4)
                revision++
                for (const client of clients) send(client, {resize: true})
            }
            else { res.writeHead(404); res.end(); return }
        }
        else if (!['/state', '/health'].includes(req.url ?? '')) { res.writeHead(404); res.end(); return }
        res.writeHead(200, {'Content-Type': 'application/json'})
        const state: FixtureState = {width, height, connections, active: clients.size, events}
        res.end(JSON.stringify(state))
    }
    catch (err) { res.writeHead(400); res.end(String(err)) }
})
rfb.listen(rfbPort, host)
control.listen(controlPort, host, () => console.log(`VNC fixture: RFB ${host}:${rfbPort}, control ${controlPort}`))
function shutdown() {
    for (const socket of sockets) socket.destroy()
    rfb.close()
    control.close()
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
