import {EventEmitter} from 'node:events'
import net from 'node:net'
import rfb from 'rfb2'
import jpeg from 'jpeg-js'
import Framebuffer from './framebuffer.js'
import keyNameToX11KeyCode, {characterKeysym} from '../plugins/util.js'

// One session per device, shared by all authenticated viewers.
export default class VncSession extends EventEmitter {
    constructor(options) {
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
        const stream = new EventEmitter()
        stream.write = data => {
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
        const client = this.client = rfb.createConnection({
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
        client.on('error', err => this.fail(err))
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
                        this.emit('frame', jpeg.encode(this.framebuffer,
                            this.options.screenJpegQuality ?? 80).data)
                    }
                    catch (err) {
                        this.fail(err)
                    }
                }, 1000 / (this.options.vncMaxFps ?? 15))
            }
        })
        return this
    }

    resize(width, height) {
        this.framebuffer = new Framebuffer(width, height)
        this.emit('size', {width, height})
    }

    pointer(x, y, buttons = this.buttons) {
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

    key(name, down) {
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

    type(text) {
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

    fail(error) {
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
        clearTimeout(this.frameTimer)
        this.socket?.destroy()
    }
}
