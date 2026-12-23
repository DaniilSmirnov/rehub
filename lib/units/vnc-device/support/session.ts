import {EventEmitter} from 'node:events'
import net from 'node:net'
import rfb from 'rfb2'
import jpegTurbo from '@julusian/jpeg-turbo'
import Framebuffer from './framebuffer.js'
import keyNameToX11KeyCode, {characterKeysym} from '../plugins/util.js'

export interface VncSessionOptions {
    deviceUrl: string
    vncPort?: number
    mjpegPort?: number
    devicePassword?: string
    vncConnectTimeout?: number
    screenJpegQuality?: number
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

// One session per device, shared by all authenticated viewers.
export default class VncSession extends EventEmitter {
    options: VncSessionOptions
    keys = new Set<number>()
    buttons = 0
    x = 0
    y = 0
    closed = false
    ready = false
    socket?: net.Socket
    client: any
    framebuffer!: Framebuffer
    timer?: NodeJS.Timeout
    frameTimer: NodeJS.Timeout | null = null

    constructor(options: VncSessionOptions) {
        super()
        this.options = options
    }

    start() {
        const socket = this.socket = net.createConnection({
            host: this.options.deviceUrl,
            port: this.options.vncPort ?? this.options.mjpegPort ?? 5900
        })
        // rfb2 throws from its parser on unsupported authentication. Contain these
        // failures within this session rather than crashing the provider process.
        const stream: any = new EventEmitter()
        stream.write = (data: Buffer) => {
            if (data.length === 12 && data.toString('ascii').startsWith('RFB ')) {
                // rfb2 otherwise always replies 3.8, even to a 3.3/3.7 server.
                const version = this.client.serverVersion
                if (!['RFB 003.003\n', 'RFB 003.007\n', 'RFB 003.008\n'].includes(version)) {
                    throw new Error('Unsupported RFB protocol version')
                }
                return socket.write(version)
            }
            return socket.write(data)
        }
        stream.end = () => socket.end()
        socket.on('data', data => {
            if (this.closed) {
                return
            }
            try {
                stream.emit('data', data)
            }
            catch (err) {
                this.fail(err)
            }
        })
        socket.on('error', err => this.fail(err))
        socket.on('close', () => this.fail(new Error('VNC connection closed')))
        this.timer = setTimeout(() => this.fail(new Error('VNC handshake timed out')),
            this.options.vncConnectTimeout ?? 10000)
        // rfb2's typings miss what is patched below, and give credentialsCallback a client argument
        // that rfb2 does not pass
        const client: any = this.client = rfb.createConnection({
            stream,
            password: this.options.devicePassword,
            credentialsCallback: (callback: (password: string) => void) => callback(this.options.devicePassword || ''),
            security: this.options.devicePassword ? [2] : [1, 2],
            encodings: [0, 1, -223]
        } as any)
        client.readSecurityResult = function(this: any) {
            // 3.7 omits SecurityResult for None; 3.3 already skips it in rfb2.
            if (this.serverVersion === 'RFB 003.007\n' && this.securityType === 1) {
                this.clientInit()
                return
            }
            this.pack_stream.unpack('L', ([result]: number[]) => {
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
        client.setPixelFormat = function(this: any) {
            Object.assign(this, {
                bpp: 32, depth: 24, isBigEndian: 0, isTrueColor: 1,
                redMax: 255, greenMax: 255, blueMax: 255,
                redShift: 16, greenShift: 8, blueShift: 0
            })
            setPixelFormat.call(this)
        }
        client.autoUpdate = true
        client.on('error', (err: Error) => this.fail(err))
        client.on('connect', () => {
            clearTimeout(this.timer)
            this.resize(client.width, client.height)
            this.ready = true
        })
        client.on('resize', (rect: {width: number, height: number}) => {
            this.resize(rect.width, rect.height)
            client.requestUpdate(false, 0, 0, rect.width, rect.height)
        })
        client.on('rect', (rect: any) => {
            this.framebuffer.apply(rect)
            if (!this.frameTimer) {
                this.frameTimer = setTimeout(() => {
                    this.frameTimer = null
                    try {
                        this.emit('frame', encodeFrame(this.framebuffer, this.options.screenJpegQuality ?? 80))
                    }
                    catch (err) {
                        this.fail(err)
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

    pointer(x: number, y: number, buttons = this.buttons) {
        if (!this.ready || !Number.isFinite(x) || !Number.isFinite(y)) {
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

    key(name: string, down: boolean) {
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

    fail(error: unknown) {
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
