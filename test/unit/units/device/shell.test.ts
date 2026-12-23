import {PassThrough} from 'node:stream'
import {afterEach, describe, expect, it, vi} from 'vitest'

vi.mock('../../../../lib/units/device/support/adb.js', () => ({default: {consume() {}}}))
vi.mock('../../../../lib/units/base-device/support/router.js', () => ({default: {consume() {}}}))
vi.mock('../../../../lib/units/base-device/support/transport.js', () => ({default: {consume() {}}}))

const {WireRouter} = await import('../../../../lib/wire/router.js')
const {ShellCommandMessage, ShellKeepAliveMessage} = await import('../../../../lib/wire/wire.js')
const shell = (await import('../../../../lib/units/device/plugins/shell.js')).default

afterEach(() => vi.useRealTimers())

const setup = async(shellResult: () => Promise<PassThrough>) => {
    const router = new WireRouter()
    const transport = {send: vi.fn()}
    const adb = {getDevice: () => ({shell: vi.fn(shellResult)})}
    await shell.invoke({serial: 'serial'}, adb, router, transport)
    const run = (timeout = 10_000) =>
        router.emitter.listeners(ShellCommandMessage.typeName)[0]('channel', {command: 'ls', timeout})
    // The reply envelopes carry protobuf bytes: tell them apart by the message type they name
    const replies = () => transport.send.mock.calls.map(([[, envelope]]) => Buffer.from(envelope).toString('latin1'))
    return {router, transport, run, replies}
}

describe('device shell plugin', () => {
    it('streams the output and answers okay at the end', async() => {
        const stream = new PassThrough()
        const {router, run, replies} = await setup(async() => stream)
        const done = run()
        await new Promise(resolve => setImmediate(resolve))
        stream.write('hello')
        stream.end()
        await done
        expect(replies().some(reply => reply.includes('hello'))).toBe(true)
        // The keepalive listener is gone once the command ends
        expect(router.emitter.listeners(ShellKeepAliveMessage.typeName)).toHaveLength(0)
    })

    it('answers fail instead of rejecting when the shell stream errors', async() => {
        const stream = new PassThrough()
        const {router, transport, run} = await setup(async() => stream)
        const done = run()
        await new Promise(resolve => setImmediate(resolve))
        stream.emit('error', new Error('device gone'))
        await expect(done).resolves.toBeUndefined()
        expect(transport.send).toHaveBeenCalledTimes(1)
        expect(Buffer.from(transport.send.mock.calls[0][0][1]).toString('latin1')).toContain('device gone')
        expect(router.emitter.listeners(ShellKeepAliveMessage.typeName)).toHaveLength(0)
    })

    it('answers fail when adb cannot open the shell', async() => {
        const {transport, run} = await setup(async() => { throw new Error('no device') })
        await expect(run()).resolves.toBeUndefined()
        expect(Buffer.from(transport.send.mock.calls[0][0][1]).toString('latin1')).toContain('no device')
    })

    it('stops a command whose keepalives stop coming', async() => {
        vi.useFakeTimers()
        const stream = new PassThrough()
        const end = vi.spyOn(stream, 'end')
        const {run} = await setup(async() => stream)
        void run(1000)
        await vi.advanceTimersByTimeAsync(999)
        expect(end).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        expect(end).toHaveBeenCalled()
    })
})
