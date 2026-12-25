import {EventEmitter} from 'node:events'
import {afterEach, describe, expect, it, vi} from 'vitest'
const state = vi.hoisted(() => ({dealer: null as any}))
vi.mock('../../../../lib/util/zmqsocket.js', () => ({DealerSocket: class extends EventEmitter {
    send = vi.fn().mockResolvedValue(undefined)
    flush = vi.fn().mockResolvedValue(undefined)
    connect = vi.fn()
    close = vi.fn().mockResolvedValue(undefined)
    constructor(public options: object) {super(); state.dealer = this}
}}))
import {createProviderControl} from '../../../../lib/units/provider/control.js'
import {DeviceDiagnosticsRequest, ProviderControlAnnounce} from '../../../../lib/wire/provider-control.js'
import {Any} from '../../../../lib/wire/google/protobuf/any.js'
import {Envelope, TransactionDoneMessage} from '../../../../lib/wire/wire.js'
import wireutil from '../../../../lib/wire/util.js'
import {deviceKey, encodeDeviceFrame} from '../../../../lib/wire/frame.js'
import {PROVIDER_CONTROL_SERIAL} from '../../../../lib/units/provider/diagnostics.js'

let control: ReturnType<typeof createProviderControl>
afterEach(async() => {await control?.close()})
describe('provider control transport', () => {
    it('announces without registering a device and replies over the transaction reply path', async() => {
        const handle = vi.fn().mockResolvedValue({diagnostics: {status: 'ready'}})
        control = createProviderControl('farm', 'tcp://127.0.0.1:1234', handle)
        const dealer = state.dealer
        expect(dealer.options.routingId).toBe(deviceKey('farm', PROVIDER_CONTROL_SERIAL))
        const announcement = Envelope.fromBinary(dealer.send.mock.calls[0][0][1])
        expect(Any.contains(announcement.message!, ProviderControlAnnounce)).toBe(true)
        const command = wireutil.pack(DeviceDiagnosticsRequest, {serial: 'usb', retry: true}, 'txn_test')
        const frames = encodeDeviceFrame('farm', PROVIDER_CONTROL_SERIAL, Buffer.from(command))
        frames.splice(3, 0, Buffer.from('api-reply-path'))
        dealer.emit('frames', frames)
        await vi.waitFor(() => expect(dealer.send).toHaveBeenCalledTimes(2))
        expect(handle).toHaveBeenCalledWith('usb', true)
        const replyFrames = dealer.send.mock.calls[1][0]
        expect(replyFrames[0].toString()).toBe('R')
        expect(replyFrames[1].toString()).toBe('api-reply-path')
        const reply = Envelope.fromBinary(replyFrames.at(-1))
        expect(reply.channel).toBe('txn_test')
        const result = Any.unpack(reply.message!, TransactionDoneMessage)
        expect(result.success).toBe(true)
        expect(JSON.parse(result.body!)).toEqual({diagnostics: {status: 'ready'}})
    })
    it('returns a refusal as a failed transaction', async() => {
        control = createProviderControl('farm', 'tcp://127.0.0.1:1234', async() => {throw new Error('Device is in use')})
        const command = wireutil.pack(DeviceDiagnosticsRequest, {serial: 'usb', retry: true}, 'txn_test')
        state.dealer.emit('frames', encodeDeviceFrame('farm', PROVIDER_CONTROL_SERIAL, Buffer.from(command)))
        await vi.waitFor(() => expect(state.dealer.send).toHaveBeenCalledTimes(2))
        const reply = Envelope.fromBinary(state.dealer.send.mock.calls[1][0].at(-1))
        expect(Any.unpack(reply.message!, TransactionDoneMessage)).toMatchObject({success: false, data: 'Device is in use'})
    })
})
