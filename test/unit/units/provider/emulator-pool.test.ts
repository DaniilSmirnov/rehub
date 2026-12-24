import {EventEmitter} from 'node:events'
import net from 'node:net'
import type {AddressInfo} from 'node:net'
import {describe, expect, it} from 'vitest'
import {BASE_ARGS, EmulatorPool} from '../../../../lib/units/provider/emulator-pool.js'
import {consolePortOf, killEmulator} from '../../../../lib/units/device/plugins/util/emulator-console.js'
import {deviceArgs, emulatorSerials} from '../../../../lib/cli/provider/index.js'
import {partial} from '../../support/partial.js'

// Fake processes and a fake clock whose timers run when the test says so
function fakeDeps() {
    let clock = 0
    const children: (EventEmitter & {args: string[], killed?: string})[] = []
    const timers: {fn: () => void, at: number}[] = []
    const deps = {
        spawn: (_binary: string, args: string[]) => {
            const child = Object.assign(new EventEmitter(), {args, killed: undefined as string | undefined, kill(signal: string) {
                child.killed = signal
                return true
            }})
            children.push(child)
            return child as any
        },
        now: () => clock,
        setTimeout: (fn: () => void, ms: number) => {
            const timer = {fn, at: clock + ms}
            timers.push(timer)
            return timer
        },
        clearTimeout: (handle: unknown) => {
            timers.splice(timers.indexOf(handle as any), 1)
        },
        log: {info() {}, warn() {}},
    }
    const advance = (ms: number) => {
        clock += ms
        for (const timer of [...timers].filter(t => t.at <= clock)) {
            timers.splice(timers.indexOf(timer), 1)
            timer.fn()
        }
    }
    return {deps, children, timers, advance}
}

describe('EmulatorPool', () => {
    it('starts every AVD headless and read-only on its own console port', () => {
        const {deps, children} = fakeDeps()
        const pool = new EmulatorPool({binary: 'emulator', avds: ['pixel', 'tablet'], extraArgs: ['-gpu', 'swiftshader_indirect']}, deps)
        expect(pool.serials).toEqual(['emulator-5554', 'emulator-5556'])
        pool.start()
        expect(children.map(c => c.args)).toEqual([
            ['-avd', 'pixel', '-port', '5554', ...BASE_ARGS, '-gpu', 'swiftshader_indirect'],
            ['-avd', 'tablet', '-port', '5556', ...BASE_ARGS, '-gpu', 'swiftshader_indirect'],
        ])
        expect(BASE_ARGS).toEqual(expect.arrayContaining(['-no-window', '-read-only', '-no-snapshot-save']))
    })

    it('starts an emulator again after it exits, backing off while it keeps failing', () => {
        const {deps, children, advance} = fakeDeps()
        const pool = new EmulatorPool({binary: 'emulator', avds: ['pixel']}, deps)
        pool.start()
        children[0].emit('exit', 1, null)
        advance(999)
        expect(children).toHaveLength(1)
        advance(1)
        expect(children).toHaveLength(2)
        children[1].emit('exit', 1, null)
        advance(1999)
        expect(children).toHaveLength(2)
        advance(1)
        expect(children).toHaveLength(3)

        // A run long enough to count as healthy resets the backoff
        advance(120_000)
        children[2].emit('exit', 0, null)
        advance(1000)
        expect(children).toHaveLength(4)
        expect(children[3].args.slice(0, 4)).toEqual(['-avd', 'pixel', '-port', '5554'])
    })

    it('stops every emulator and starts none again', () => {
        const {deps, children, timers, advance} = fakeDeps()
        const pool = new EmulatorPool({binary: 'emulator', avds: ['a', 'b']}, deps)
        pool.start()
        children[0].emit('exit', 1, null)
        pool.stop()
        expect(timers).toHaveLength(0)
        expect(children[1].killed).toBe('SIGTERM')
        children[1].emit('exit', null, 'SIGTERM')
        advance(120_000)
        expect(children).toHaveLength(2)
    })

    it('refuses more emulators than there are console ports', () => {
        const {deps} = fakeDeps()
        expect(() => new EmulatorPool({binary: 'e', avds: Array(66).fill('x')}, deps)).toThrow(/Too many/)
        expect(() => new EmulatorPool({binary: 'e', avds: ['x'], firstPort: 5555}, deps)).toThrow(/even/)
    })

    it('tells the device processes of its emulators to reset on release', () => {
        const argv = partial<Parameters<typeof deviceArgs>[0]>({emulatorAvd: ['pixel', 'tablet'], emulatorResetOnRelease: true, vncInitialSize: [1, 1], silentAllowedEmail: []})
        expect(emulatorSerials(argv)).toEqual(['emulator-5554', 'emulator-5556'])
        const flag = (serial: string) => {
            const args = deviceArgs(argv, serial, [1, 2], 'tcp://p')
            return args[args.indexOf('--emulator-reset-on-release') + 1]
        }
        expect(flag('emulator-5556')).toBe(true)
        expect(flag('emulator-5558')).toBe(false)
        expect(flag('R58')).toBe(false)
    })
})

describe('emulator console', () => {
    it('reads the console port from the serial', () => {
        expect(consolePortOf('emulator-5554')).toBe(5554)
        expect(consolePortOf('R58M123')).toBeNull()
        expect(consolePortOf('10.0.0.1:5555')).toBeNull()
    })

    it('authenticates and sends kill after the banner', async() => {
        const received: string[] = []
        const server = net.createServer(socket => {
            socket.write('Android Console: type \'help\' for a list of commands\r\nOK\r\n')
            socket.on('data', data => {
                received.push(String(data))
                if (String(data).includes('kill')) {
                    socket.end('OK: killing emulator, bye bye\r\n')
                }
            })
        })
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
        try {
            const output = await killEmulator((server.address() as AddressInfo).port, 'secret')
            expect(received.join('')).toBe('auth secret\nkill\n')
            expect(output).toContain('bye bye')
        }
        finally {
            server.close()
        }
    })
})
