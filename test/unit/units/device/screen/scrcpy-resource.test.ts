import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {describe, expect, it, vi} from 'vitest'
import {SCRCPY_VERSION} from '../../../../../lib/units/device/resources/scrcpy-release.js'
import {SCRCPY_CODEC_H264, type ScrcpyStreamItem} from '../../../../../lib/units/device/resources/util/scrcpy-stream.js'
import type {ScrcpyResource} from '../../../../../lib/units/device/resources/scrcpy.js'

vi.mock('../../../../../lib/units/device/support/adb.js', () => ({default: {consume() {}}}))
// The server binary is only pushed, never read: any existing file will do
vi.mock('../../../../../lib/util/pathutil.js', () => ({root: () => import.meta.filename}))

const scrcpy = (await import('../../../../../lib/units/device/resources/scrcpy.js')).default

/** Set up the resource and fail the test unless the server was pushed. */
async function availableScrcpy(adb: unknown) {
    const resource: ScrcpyResource = await scrcpy.invoke({serial: 'serial'}, adb)
    if (!resource.available) {
        throw new Error('scrcpy resource is unavailable')
    }
    return resource
}

const ended = (session: {once(event: 'end', listener: () => void): unknown}) =>
    new Promise<void>(resolve => session.once('end', resolve))

// What scrcpy-server writes first on its video socket
const codec = Buffer.alloc(4)
codec.writeUInt32BE(SCRCPY_CODEC_H264)
const session = Buffer.alloc(12)
session.writeUInt32BE(0x80000000, 0)
session.writeUInt32BE(720, 4)
session.writeUInt32BE(1280, 8)
const config = Buffer.concat([Buffer.from([0x40, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3]), Buffer.from('sps')])

const fakeAdb = (refusals: number, initial = Buffer.concat([codec, session, config])) => {
    const calls = {shell: [] as string[], openLocal: [] as string[], push: [] as string[]}
    const device = {
        push: async(_src: string, dest: string) => {
            calls.push.push(dest)
            // Like @u4/adbkit: push() resolves once the transfer has already ended,
            // so a listener for 'end' attached afterwards never fires
            const transfer = Object.assign(new EventEmitter(), {waitForEnd: async() => {}})
            transfer.emit('end')
            return transfer
        },
        shell: async(cmd: string) => {
            calls.shell.push(cmd)
            return new PassThrough()
        },
        openLocal: async(address: string) => {
            calls.openLocal.push(address)
            if (calls.openLocal.length <= refusals) {
                throw new Error('closed')
            }
            // The server has written everything before anyone listens
            const socket = new PassThrough()
            socket.end(initial)
            return socket
        }
    }
    return {adb: {getDevice: () => device}, calls}
}

describe('scrcpy resource', () => {
    it('starts the server and hands over the stream from its first packet', async() => {
        const {adb, calls} = fakeAdb(2)
        const resource = await availableScrcpy(adb)
        expect(calls.push).toEqual([`/data/local/tmp/devicehub-scrcpy-server-${SCRCPY_VERSION}.jar`])

        const items: ScrcpyStreamItem[] = []
        const started = await resource.start({maxSize: 1280, maxFps: 30, bitRate: 4000000}, item => items.push(item))
        await ended(started)

        const [cmd] = calls.shell
        expect(cmd).toContain(`com.genymobile.scrcpy.Server ${SCRCPY_VERSION} `)
        expect(cmd).toContain('max_size=1280')
        expect(cmd).toContain('video_bit_rate=4000000')
        expect(cmd).toContain('audio=false')
        expect(cmd).toContain('control=false')
        // Retried until the server listened, on the socket named after its scid
        const scid = /scid=([0-9a-f]{8})/.exec(cmd)![1]
        expect(calls.openLocal).toEqual(Array(3).fill(`localabstract:scrcpy_${scid}`))

        expect(items.map(item => item.type)).toEqual(['codec', 'session', 'packet'])
        expect(items[2]).toMatchObject({config: true})
    })

    it('opens an independent audio-only raw PCM stream', async() => {
        const rawCodec = Buffer.from([0, 0x72, 0x61, 0x77])
        const header = Buffer.alloc(12)
        header.writeUInt32BE(4, 8)
        const pcm = Buffer.from([0, 0, 255, 127])
        const {adb, calls} = fakeAdb(0, Buffer.concat([rawCodec, header, pcm]))
        const resource = await availableScrcpy(adb)
        const items: ScrcpyStreamItem[] = []
        const started = await resource.startAudio(item => items.push(item))
        await ended(started)
        expect(calls.shell[0]).toContain('audio=true')
        expect(calls.shell[0]).toContain('video=false')
        expect(calls.shell[0]).toContain('audio_codec=raw')
        expect(calls.shell[0]).not.toContain('undefined')
        expect(items.map(item => item.type)).toEqual(['codec', 'packet'])
        const [, audio] = items
        expect(audio.type === 'packet' && audio.raw.subarray(12)).toEqual(pcm)
    })

    it('ends cleanly when Android disables audio capture', async() => {
        const {adb} = fakeAdb(0, Buffer.alloc(4))
        const resource = await availableScrcpy(adb)
        const onItem = vi.fn()
        const started = await resource.startAudio(onItem)
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(started.ended).toBe(true)
        expect(onItem).not.toHaveBeenCalled()
    })

    it('gives up when the server never listens', async() => {
        const {adb} = fakeAdb(Infinity)
        const resource = await availableScrcpy(adb)
        await expect(resource.start({maxSize: 1280, maxFps: 30, bitRate: 4000000}, () => {})).rejects.toThrow('closed')
    }, 15000) // retries for 10 s before giving up
})
