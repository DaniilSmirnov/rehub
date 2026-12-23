import {describe, expect, it} from 'vitest'
import {
    DEFAULT_BIT_RATE,
    MAX_BIT_RATE,
    RecorderError,
    ScreenRecorder,
    SEGMENT_SECONDS,
} from '../../../../lib/units/device/plugins/util/screen-recorder.js'

// A fake device: screenrecord runs until its time limit passes on a fake clock or SIGINT arrives
function fakeDevice({emptySegments = [] as number[], failStart = false} = {}) {
    let clock = 1_000_000
    const commands: string[][] = []
    const uploaded: string[] = []
    const removed: string[] = []
    let running: {resolve: () => void, endsAt: number} | null = null
    const tick = async(seconds: number) => {
        for (let i = 0; i < seconds; i++) {
            clock += 1000
            if (running && clock >= running.endsAt) {
                const r = running
                running = null
                r.resolve()
            }
            await new Promise(resolve => setImmediate(resolve))
        }
    }
    const deps = {
        run: (argv: string[]) => {
            commands.push(argv)
            if (argv[0] === 'screenrecord') {
                if (failStart) {
                    return Promise.reject(new Error('no screenrecord'))
                }
                const limit = Number(argv[argv.indexOf('--time-limit') + 1])
                return new Promise<string>(resolve => {
                    running = {resolve: () => resolve(''), endsAt: clock + limit * 1000}
                })
            }
            if (argv[0] === 'sh' && running) {
                const r = running
                running = null
                r.resolve()
            }
            return Promise.resolve('')
        },
        upload: async(path: string, name: string) => {
            const index = Number(path.match(/-(\d+)\.mp4$/)![1])
            if (emptySegments.includes(index)) {
                throw new Error('empty')
            }
            uploaded.push(path)
            return {href: `/s/blob/x/${name}`, name}
        },
        remove: async(path: string) => {
            removed.push(path)
        },
        now: () => clock,
        sleep: () => new Promise<void>(resolve => setImmediate(resolve)),
    }
    return {deps, commands, uploaded, removed, tick}
}

const recordCommands = (commands: string[][]) => commands.filter(c => c[0] === 'screenrecord')

describe('ScreenRecorder', () => {
    it('records one segment and uploads it on stop', async() => {
        const device = fakeDevice()
        const recorder = new ScreenRecorder('serial1', device.deps)
        recorder.start()
        await device.tick(5)
        const files = await recorder.stop()
        expect(files).toEqual([{href: '/s/blob/x/serial1-1000000-1.mp4', name: 'serial1-1000000-1.mp4'}])
        const [command] = recordCommands(device.commands)
        expect(command).toEqual([
            'screenrecord', '--bit-rate', String(DEFAULT_BIT_RATE), '--time-limit', String(SEGMENT_SECONDS),
            '/data/local/tmp/devicehub-record-1000000-0.mp4',
        ])
        expect(recorder.recording).toBe(false)
    })

    it('chains segments past the screenrecord time limit', async() => {
        const device = fakeDevice()
        const recorder = new ScreenRecorder('s', device.deps)
        recorder.start()
        await device.tick(SEGMENT_SECONDS * 2 + 10)
        const files = await recorder.stop()
        expect(files.map(f => f.name)).toEqual(['s-1000000-1.mp4', 's-1000000-2.mp4', 's-1000000-3.mp4'])
    })

    it('stops by itself at maxDuration, with a shorter last segment', async() => {
        const device = fakeDevice()
        const recorder = new ScreenRecorder('s', device.deps)
        recorder.start({maxDuration: SEGMENT_SECONDS + 20})
        await device.tick(SEGMENT_SECONDS + 60)
        const commands = recordCommands(device.commands)
        expect(commands).toHaveLength(2)
        expect(commands[1][4]).toBe('20')
        expect(await recorder.stop()).toHaveLength(2)
    })

    it('clamps the bit rate', async() => {
        const device = fakeDevice()
        const recorder = new ScreenRecorder('s', device.deps)
        recorder.start({bitRate: 999_000_000})
        await device.tick(1)
        expect(recordCommands(device.commands)[0][2]).toBe(String(MAX_BIT_RATE))
        await recorder.stop()
    })

    it('refuses a second start and a stop without a recording', async() => {
        const device = fakeDevice()
        const recorder = new ScreenRecorder('s', device.deps)
        await expect(recorder.stop()).rejects.toBeInstanceOf(RecorderError)
        recorder.start()
        expect(() => recorder.start()).toThrow(RecorderError)
        await recorder.stop()
    })

    it('skips empty segments and fails when nothing was recorded', async() => {
        const device = fakeDevice({emptySegments: [0]})
        const recorder = new ScreenRecorder('s', device.deps)
        recorder.start()
        await device.tick(1)
        await expect(recorder.stop()).rejects.toThrow('Nothing was recorded')
        expect(device.removed).toEqual(['/data/local/tmp/devicehub-record-1000000-0.mp4'])
    })

    it('ends the recording when screenrecord cannot start', async() => {
        const device = fakeDevice({failStart: true, emptySegments: [0]})
        const recorder = new ScreenRecorder('s', device.deps)
        recorder.start()
        await device.tick(1)
        expect(recordCommands(device.commands)).toHaveLength(1)
        await expect(recorder.stop()).rejects.toBeInstanceOf(RecorderError)
    })

    it('discards without uploading', async() => {
        const device = fakeDevice()
        const recorder = new ScreenRecorder('s', device.deps)
        recorder.start()
        await device.tick(SEGMENT_SECONDS + 5)
        await recorder.discard()
        expect(device.uploaded).toEqual([])
        expect(device.removed).toHaveLength(2)
        expect(recorder.recording).toBe(false)
    })
})
