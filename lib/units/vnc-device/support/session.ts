import {asError} from '../../../util/validation.js'
import jpegTurbo from '@julusian/jpeg-turbo'
import { EventEmitter } from 'node:events'
import net from 'node:net'
import keyNameToX11KeyCode,{ characterKeysym } from '../plugins/util.js'
import Framebuffer from './framebuffer.js'
import { createRfbConnection,type RfbClient,type RfbStream } from './rfb-client.js'

export interface VncSessionOptions {
    deviceUrl: string
    devicePassword?: string
    vncPort?: number
    mjpegPort?: number
    screenJpegQuality?: number
    vncConnectTimeout?: number
    vncMaxFps?: number
}
// The framebuffer as a JPEG. libjpeg-turbo takes a few milliseconds for a full HD frame,
// where the pure JS encoder took over a hundred and blocked the device process meanwhile
export const encodeFrame = (framebuffer: Framebuffer, quality: number): Buffer =>
    jpegTurbo.compressSync(framebuffer.data, {
        format: jpegTurbo.FORMAT_BGRX,
        width: framebuffer.width,
        height: framebuffer.height,
        quality,
        subsampling: jpegTurbo.SAMP_420,
    })

class InjectedStream extends EventEmitter implements RfbStream {
    constructor(readonly write: (data: Buffer | string) => boolean, readonly end: () => unknown) {super()}
}

// One session per device, shared by all authenticated viewers.
export default class VncSession extends EventEmitter {
    declare options: VncSessionOptions
    declare keys: Set<number>
    declare buttons: number
    declare x: number
    declare y: number
    declare closed: boolean
    declare socket: net.Socket
    declare timer: NodeJS.Timeout
    declare client: RfbClient
    declare ready: boolean
    declare frameTimer: NodeJS.Timeout | null
    declare framebuffer: Framebuffer

    constructor(options: VncSessionOptions) {
        super()
        this.options = options
        this.keys = new Set()
        this.buttons = 0
        this.x = this.y = 0
        this.closed = false
    }

    start() {
        const socket = this.socket = net.createConnection({
            host: this.options.deviceUrl,
            port: this.options.vncPort ?? this.options.mjpegPort ?? 5900
        })
        // rfb2 throws from its parser on unsupported authentication. Contain these
        // failures within this session rather than crashing the provider process.
        const stream = new InjectedStream(data => {
            if (data.length === 12 && data.toString('ascii').startsWith('RFB ')) {
                // rfb2 otherwise always replies 3.8, even to a 3.3/3.7 server.
                const version = this.client.serverVersion
                if (!['RFB 003.003\n', 'RFB 003.007\n', 'RFB 003.008\n'].includes(version)) {
                    throw new Error('Unsupported RFB protocol version')
                }
                return socket.write(version)
            }
            return socket.write(data)
        }, () => socket.end())
        socket.on('data', data => {
            if (this.closed) {
                return
            }
            try {
                stream.emit('data', data)
            }
            catch (err: unknown) {
                this.fail(asError(err))
            }
        })
        socket.on('error', err => this.fail(asError(err)))
        socket.on('close', () => this.fail(new Error('VNC connection closed')))
        this.timer = setTimeout(() => this.fail(new Error('VNC handshake timed out')),
            this.options.vncConnectTimeout ?? 10000)
        const client = this.client = createRfbConnection({
            stream,
            password: this.options.devicePassword,
            credentialsCallback: callback => callback(this.options.devicePassword || ''),
            security: this.options.devicePassword ? [2] : [1, 2],
            encodings: [0, 1, -223]
        })
        client.readSecurityResult = function() {
            // 3.7 omits SecurityResult for None; 3.3 already skips it in rfb2.
            if (this.serverVersion === 'RFB 003.007\n' && this.securityType === 1) {
                this.clientInit()
                return
            }
            this.pack_stream.unpack('L', ([result]) => {
                if (result === 0) {
                    this.clientInit()
                }
                else if (this.serverVersion === 'RFB 003.008\n') {
                    this.readError()
                }
                else {
                    this.emit('error', new Error('VNC authentication failed'))
                }
            })
        }
        const setPixelFormat = client.setPixelFormat
        client.setPixelFormat = function() {
            Object.assign(this, {
                bpp: 32, depth: 24, isBigEndian: 0, isTrueColor: 1,
                redMax: 255, greenMax: 255, blueMax: 255,
                redShift: 16, greenShift: 8, blueShift: 0
            })
            setPixelFormat.call(this)
        }
        client.autoUpdate = true
        client.on('error', err => this.fail(asError(err)))
        client.on('connect', () => {
            clearTimeout(this.timer)
            this.resize(client.width, client.height)
            this.ready = true
        })
        client.on('resize', rect => {
            this.resize(rect.width, rect.height)
            client.requestUpdate(false, 0, 0, rect.width, rect.height)
        })
        client.on('rect', rect => {
            this.framebuffer.apply(rect)
            if (!this.frameTimer) {
                this.frameTimer = setTimeout(() => {
                    this.frameTimer = null
                    try {
                        this.emit('frame', encodeFrame(this.framebuffer, this.options.screenJpegQuality ?? 80))
                    }
                    catch (err: unknown) {
                        this.fail(asError(err))
                    }
                }, 1000 / (this.options.vncMaxFps ?? 15))
            }
        })
        return this
    }

    resize(width: number, height: number) {
        this.framebuffer = new Framebuffer(width, height)
        this.emit('size', {width, height})
    }

    pointer(x: unknown, y: unknown, buttons = this.buttons) {
        if (!this.ready || typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
            return
        }
        this.x = Math.round(Math.max(0, Math.min(1, x)) * (this.framebuffer.width - 1))
        this.y = Math.round(Math.max(0, Math.min(1, y)) * (this.framebuffer.height - 1))
        this.buttons = buttons
        this.client.pointerEvent(this.x, this.y, buttons)
    }

    releasePointer() {
        if (this.ready) {
            this.buttons = 0
            this.client.pointerEvent(this.x, this.y, 0)
        }
    }

    key(name: string|Iterable<string>|ArrayLike<string>, down: boolean) {
        const code = keyNameToX11KeyCode(name)
        if (this.ready && code !== null) {
            this.client.keyEvent(code, Number(down))
            if (down) {
                this.keys.add(code)
            }
            else {
                this.keys.delete(code)
            }
        }
    }

    type(text: unknown) {
        if (!this.ready || typeof text !== 'string') {
            return
        }
        for (const char of text) {
            const code = characterKeysym(char)
            this.client.keyEvent(code, 1)
            this.client.keyEvent(code, 0)
        }
    }

    reset() {
        if (this.ready) {
            this.client.pointerEvent(this.x, this.y, 0)
            for (const code of this.keys) {
                this.client.keyEvent(code, 0)
            }
        }
        this.buttons = 0
        this.keys.clear()
    }

    fail(error: Error) {
        if (!this.closed) {
            this.close()
            this.emit('failure', error instanceof Error ? error : new Error(String(error)))
        }
    }

    close() {
        if (this.closed) {
            return
        }
        this.closed = true
        this.reset()
        this.ready = false
        clearTimeout(this.timer)
        clearTimeout(this.frameTimer ?? undefined)
        this.socket?.destroy()
    }
}
