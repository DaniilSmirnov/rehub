import {EventEmitter} from 'node:events'
import {describe, expect, it, vi} from 'vitest'
import {AudioRelay, type AudioSession} from '../../../../../lib/units/device/plugins/screen/util/audio-relay.js'
import type {ScrcpyStreamItem} from '../../../../../lib/units/device/resources/util/scrcpy-stream.js'

type Emit = (item: ScrcpyStreamItem) => void
/** A media packet as scrcpy frames it: a 12-byte header, then the payload. */
const packet = (raw: Buffer): ScrcpyStreamItem => ({type: 'packet', config: false, keyFrame: false, pts: 0n, raw})

const client = () => Object.assign(new EventEmitter(), {
    readyState: 1, bufferedAmount: 0, send: vi.fn(), close: vi.fn()
})
const session = () => Object.assign(new EventEmitter(), {stop: vi.fn(), ended: false})
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

describe('audio relay', () => {
    it('shares one capture, announces PCM before frames, and stops after the last listener', async() => {
        const capture = session()
        let emit: Emit = () => {}
        const resource = {startAudio: vi.fn(async(callback: typeof emit) => {
            emit = callback
            callback({type: 'codec', codec: 0x00726177})
            return capture
        })}
        const relay = new AudioRelay(resource)
        const first = client()
        const second = client()
        relay.add(first)
        relay.add(second)
        await tick()
        expect(resource.startAudio).toHaveBeenCalledTimes(1)
        expect(JSON.parse(first.send.mock.calls[0][0])).toMatchObject({type: 'audio_start', channels: 2})
        expect(second.send).toHaveBeenCalledTimes(1)
        const pcm = Buffer.from([1, 2, 3, 4])
        emit(packet(Buffer.concat([Buffer.alloc(12), pcm])))
        expect(first.send.mock.calls[1][0]).toEqual(pcm)
        first.emit('close')
        expect(capture.stop).not.toHaveBeenCalled()
        second.emit('close')
        expect(capture.stop).toHaveBeenCalledTimes(1)
    })

    it('disposes a capture that finishes starting after the session was revoked', async() => {
        let resolve!: (value: AudioSession) => void
        const relay = new AudioRelay({startAudio: () => new Promise<AudioSession>(r => { resolve = r })})
        const ws = client()
        relay.add(ws)
        relay.close()
        expect(ws.close).toHaveBeenCalledWith(1008, 'Device session ended')
        const capture = session()
        resolve(capture)
        await tick()
        expect(capture.stop).toHaveBeenCalledTimes(1)
    })

    it('reports disabled capture and startup failures without affecting the screen', async() => {
        const starts: Array<() => Promise<AudioSession>> = [async() => Object.assign(session(), {ended: true}), async() => { throw Error('no audio') }]
        for (const startAudio of starts) {
            const relay = new AudioRelay({startAudio})
            const ws = client()
            relay.add(ws)
            await tick()
            expect(ws.close).toHaveBeenCalledWith(1011, 'Device audio unavailable')
        }
    })

    it('disconnects slow listeners instead of queuing stale sound', async() => {
        let emit!: Emit
        const relay = new AudioRelay({startAudio: async(callback: typeof emit) => {
            emit = callback
            return session()
        }})
        const ws = client()
        ws.bufferedAmount = 200000
        relay.add(ws)
        await tick()
        emit(packet(Buffer.alloc(16)))
        expect(ws.close).toHaveBeenCalledWith(1013, 'Audio listener too slow')
        expect(ws.send).not.toHaveBeenCalled()
    })
})
