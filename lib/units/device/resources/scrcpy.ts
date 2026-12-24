import {errorMessage as formatCaughtError} from '../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import { Client } from '@u4/adbkit/dist/index.js'
import { randomInt } from 'crypto'
import EventEmitter from 'events'
import { existsSync } from 'fs'
import type { Duplex } from 'node:stream'
import split from 'split'
import logger,{ Log } from '../../../util/logger.js'
import { root } from '../../../util/pathutil.js'
import adb from '../support/adb.js'
import { SCRCPY_SERVER_PATH,SCRCPY_VERSION } from './scrcpy-release.js'
import type { ScrcpyStreamItem } from './util/scrcpy-stream.js'
import { SCRCPY_CODEC_H264,ScrcpyStreamParser } from './util/scrcpy-stream.js'

const DEST = `/data/local/tmp/devicehub-scrcpy-server-${SCRCPY_VERSION}.jar`

// Independent video or audio scrcpy server; input stays with minitouch and the agent.
// Emits 'item' with each parsed stream item and 'end' when the stream stops.
export class ScrcpySession extends EventEmitter<{item: [ScrcpyStreamItem]; end: []}> {
    declare adb: Client
    declare serial: string
    declare log: Log
    declare output: Duplex | null
    declare socket: Duplex | null
    declare ended: boolean

    constructor(adb: Client, serial: string, log: Log) {
        super()
        this.adb = adb
        this.serial = serial
        this.log = log
        this.output = null
        this.socket = null
        this.ended = false
    }

    async start({maxSize, maxFps, bitRate, audioOnly = false}: ScrcpyStartConfig) {
        const scid = randomInt(0, 0x7fffffff).toString(16).padStart(8, '0')
        const args = [
            SCRCPY_VERSION,
            `scid=${scid}`,
            'log_level=info',
            `audio=${audioOnly}`,
            ...(audioOnly ? ['video=false', 'audio_codec=raw', 'audio_source=output'] : []),
            'control=false',
            ...(!audioOnly ? [
                'video_codec=h264',
                `max_size=${maxSize}`,
                `video_bit_rate=${bitRate}`,
                `max_fps=${maxFps}`,
                'video_codec_options=i-frame-interval=2'
            ] : []),
            'tunnel_forward=true',
            'send_device_meta=false',
            'send_dummy_byte=false',
            'cleanup=false'
        ]
        const cmd = `CLASSPATH=${DEST} app_process / com.genymobile.scrcpy.Server ${args.join(' ')}`
        this.log.info(cmd)

        this.output = await this.adb.getDevice(this.serial).shell(cmd)
        this.output.pipe(split()).on('data', (line ) => {
            const trimmed = line.toString().trim()
            if (trimmed) {
                this.log.info('scrcpy says: "%s"', trimmed)
            }
        })
        this.output.on('end', () => this._end())
        this.output.on('error', () => this._end())

        // The server takes well under a second to listen on an idle device, but
        // several while the device is busy (cleaned up after a session)
        this.socket = await this._connect(`localabstract:scrcpy_${scid}`, 50, 200)
        if (this.ended) {
            this.socket.destroy()
            return
        }
        const parser = new ScrcpyStreamParser()
        this.socket.on('data', (chunk ) => {
            for (const item of parser.push(chunk)) {
                if (item.type === 'codec' && item.codec !== (audioOnly ? 0x00726177 : SCRCPY_CODEC_H264)) {
                    this.log.warn('Unavailable scrcpy stream (codec 0x%s)', item.codec.toString(16))
                    this._end()
                    this.stop()
                    return
                }
                this.emit('item', item)
            }
        })
        // Waiting for 'readable' paused the stream: 'data' alone would not restart it
        this.socket.resume()
        this.socket.on('end', () => this._end())
        this.socket.on('error', (err ) => {
            this.log.warn('scrcpy socket error: %s', err.message)
            this._end()
        })
    }

    // The server listens only once it is up: retry until it accepts
    async _connect(address: string, times: number, delay: number|undefined) {
        for (let attempt = 1; ; attempt++) {
            try {
                const socket = await this.adb.getDevice(this.serial).openLocal(address)
                // adb accepts the connection even before anything listens on
                // the device side; the first byte tells it is really open
                await new Promise<void>((resolve, reject) => {
                    const onReadable = () => {
                        cleanup()
                        resolve()
                    }
                    const timer = setTimeout(onTimeout, 3000)
                    function onTimeout() {
                        cleanup()
                        socket.destroy()
                        reject(new Error('scrcpy socket timed out'))
                    }
                    const onEnd = () => {
                        cleanup()
                        socket.destroy()
                        reject(new Error('closed'))
                    }
                    const onError = (err: Error ) => {
                        cleanup()
                        socket.destroy()
                        reject(err)
                    }
                    const cleanup = () => {
                        clearTimeout(timer)
                        socket.removeListener('readable', onReadable)
                        socket.removeListener('end', onEnd)
                        socket.removeListener('error', onError)
                    }
                    socket.once('readable', onReadable)
                    socket.once('end', onEnd)
                    socket.once('error', onError)
                })
                return socket
            }
            catch (err: unknown) {
                if (this.ended || attempt >= times) {
                    throw err
                }
                await new Promise(resolve => setTimeout(resolve, delay))
            }
        }
    }

    _end() {
        if (this.ended) {
            return
        }
        this.ended = true
        this.emit('end')
    }

    // The server exits once its media socket closes
    stop() {
        this.ended = true
        this.socket?.destroy()
        this.output?.end()
    }
}

export interface ScrcpyStartConfig {
    maxSize?: number
    maxFps?: number
    bitRate?: number
    audioOnly?: boolean
}

/** The scrcpy resource: either the server was pushed and streams can start, or it is unavailable. */
export type ScrcpyResource =
    | {available: false; start?: undefined; startAudio?: undefined}
    | {
        available: true
        start(config: ScrcpyStartConfig, onItem: (item: ScrcpyStreamItem) => void): Promise<ScrcpySession>
        startAudio(onItem: (item: ScrcpyStreamItem) => void): Promise<ScrcpySession>
    }

const UNAVAILABLE: ScrcpyResource = {available: false}

export default syrup.serial()
    .dependency(adb)
    .define(async function(options, adb): Promise<ScrcpyResource> {
        const log = logger.createLogger('device:resources:scrcpy')
        const src = root(SCRCPY_SERVER_PATH)

        if (!existsSync(src)) {
            log.warn('%s is missing (run scripts/fetch-scrcpy-server.mts): falling back to minicap', SCRCPY_SERVER_PATH)
            return UNAVAILABLE
        }

        try {
            const transfer = await adb.getDevice(options.serial).push(src, DEST, 0o644)
            // waitForEnd() also resolves when the push already finished: a small
            // file can end before an 'end' listener is attached, which hung setup
            await transfer.waitForEnd()
        }
        catch (err: unknown) {
            log.error('Unable to push the scrcpy server: %s', formatCaughtError(err) || err)
            return UNAVAILABLE
        }

        const start = async(config: ScrcpyStartConfig, onItem: (item: ScrcpyStreamItem) => void): Promise<ScrcpySession> => {
            const session = new ScrcpySession(adb, options.serial, log)
            session.on('item', onItem)
            try {
                await session.start(config)
            }
            catch (err: unknown) {
                session.stop()
                throw err
            }
            return session
        }

        return {
            available: true,
            // `onItem` is attached before the stream flows: the session and
            // config packets come first and are needed to decode anything
            start,
            startAudio: (onItem: (item: ScrcpyStreamItem) => void) => start({audioOnly: true}, onItem),
        }
    })
