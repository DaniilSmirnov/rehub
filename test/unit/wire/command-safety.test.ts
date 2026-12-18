import {describe, it, expect, vi} from 'vitest'
import {EventEmitter} from 'node:events'
import {DeviceTransport, DeviceWire} from '../../../lib/wire/device-transport.js'
import {TransactionManager} from '../../../lib/wire/transmanager.js'
import {AppTransport} from '../../../lib/wire/app-transport.js'
import {Envelope, GetPresentDevices} from '../../../lib/wire/wire.js'
import {Any} from '../../../lib/wire/google/protobuf/any.js'
import {encodeDeviceFrame, classifyFrames} from '../../../lib/wire/frame.js'

const command = (channel: string, commandDeadline?: number) => encodeDeviceFrame('p', 's',
    Buffer.from(Envelope.toBinary({channel, commandDeadline, message: Any.pack({}, GetPresentDevices)})))

class Dealer extends EventEmitter {
    send = vi.fn(async (_frames: Buffer[]) => {})
    close = vi.fn(async () => {})
    flush = vi.fn(async () => {})
}

describe('command safety', () => {
    it('never dispatches expired or duplicate transactions to device plugins', async () => {
        const dealer = new Dealer()
        const device = new DeviceTransport(dealer as any)
        const execute = vi.fn()
        device.on('message', execute)
        try {
            dealer.emit('frames', command('txn_expired', Date.now() - 1))
            dealer.emit('frames', command('txn_new', Date.now() + 10000))
            dealer.emit('frames', command('txn_new', Date.now() + 10000))
            expect(execute).toHaveBeenCalledTimes(1)
        } finally { await device.close() }
    })

    it('bounds retained commands without evicting duplicate protection', () => {
        const wire = new DeviceWire({maxPendingCommands: 1})
        expect(wire.receiveCommand(command('txn_a'))).not.toBeNull()
        expect(wire.receiveCommand(command('txn_b'))).toBeNull()
        expect(wire.receiveCommand(command('txn_a'))).toBeNull()
    })

    it('keeps duplicate protection through a long command deadline', () => {
        let now = 0
        const wire = new DeviceWire({ttl: 100, clock: () => now})
        const frames = command('txn_long', 1000)
        expect(wire.receiveCommand(frames)).not.toBeNull()
        now = 200
        wire.sweep()
        expect(wire.receiveCommand(frames)).toBeNull()
        now = 1001
        wire.sweep()
        expect(wire.receiveCommand(frames)).toBeNull() // expired even after eviction
    })

    it('repairs failed broadcast registration and stops refreshing on close', async () => {
        vi.useFakeTimers()
        const dealer = new Dealer()
        dealer.send.mockRejectedValueOnce(new Error('temporarily full'))
        const app = new AppTransport(dealer as any)
        try {
            app.registerBroadcast()
            await vi.advanceTimersByTimeAsync(10000)
            expect(dealer.send).toHaveBeenCalledTimes(2)
            await app.close()
            await vi.advanceTimersByTimeAsync(10000)
            expect(dealer.send).toHaveBeenCalledTimes(2)
        } finally { await app.close(); vi.useRealTimers() }
    })

    it('rejects invalid deadlines and still allows legacy envelopes', () => {
        const wire = new DeviceWire()
        expect(wire.receiveCommand(command('txn_nan', NaN))).toBeNull()
        expect(wire.receiveCommand(command('txn_inf', Infinity))).toBeNull()
        expect(wire.receiveCommand(command('txn_legacy'))).not.toBeNull()
    })

    it('propagates asynchronous send failure and clears pending transactions', async () => {
        const dealer = new Dealer()
        dealer.send.mockRejectedValue(new Error('queue full'))
        const app = new AppTransport(dealer as any)
        const manager = new TransactionManager(app)
        await expect(manager.runTransaction('p', 's', GetPresentDevices, {})).rejects.toThrow('queue full')
        expect((manager as any).pending.size).toBe(0)
        await app.close()
    })

    it('sends an execution deadline and rejects outstanding transactions on close', async () => {
        const dealer = new Dealer()
        const app = new AppTransport(dealer as any)
        const manager = new TransactionManager(app)
        const start = Date.now()
        const result = manager.runTransaction('p', 's', GetPresentDevices, {}, {timeout: 500})
        const assertion = expect(result).rejects.toThrow('transport closed')
        const envelope = Envelope.fromBinary(dealer.send.mock.calls[0][0].at(-1)!)
        expect(envelope.commandDeadline).toBeGreaterThanOrEqual(start + 500)
        await app.close()
        await assertion
        expect((manager as any).pending.size).toBe(0)
    })

    it('rejects invalid transaction timeouts before sending', async () => {
        const dealer = new Dealer()
        const app = new AppTransport(dealer as any)
        const manager = new TransactionManager(app)
        for (const timeout of [0, -1, NaN, Infinity, 2147483648]) {
            await expect(manager.runTransaction('p', 's', GetPresentDevices, {}, {timeout})).rejects.toThrow('Invalid')
        }
        expect(dealer.send).not.toHaveBeenCalled()
        await app.close()
    })

    it('rejects truncated and oversized multipart headers', () => {
        for (const frames of [[], [Buffer.from('D')], Array(33).fill(Buffer.from('H'))]) {
            expect(() => classifyFrames(frames, {routerPrepended: false})).toThrow()
        }
    })
})
