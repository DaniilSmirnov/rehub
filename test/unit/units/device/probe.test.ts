import {describe, expect, it, vi} from 'vitest'
import {WireRouter} from '../../../../lib/wire/router.js'
import {DeviceIdentityMessage, Envelope, ProbeMessage} from '../../../../lib/wire/wire.js'
import {Any} from '../../../../lib/wire/google/protobuf/any.js'
import wireutil from '../../../../lib/wire/util.js'

vi.mock('../../../../lib/units/base-device/support/router.js', () => ({default: {consume() {}}}))
vi.mock('../../../../lib/units/base-device/support/transport.js', () => ({default: {consume() {}}}))
vi.mock('../../../../lib/units/device/plugins/util/identity.js', () => ({default: {consume() {}}}))
const {default: probePlugin} = await import('../../../../lib/units/device/plugins/probe.js')

describe('Android probe', () => {
    it('answers a probe with the device identity', async() => {
        const router = new WireRouter()
        const send = vi.fn()
        await probePlugin.invoke({serial: 'R58'}, {send}, router, {
            platform: 'Android',
            manufacturer: 'SAMSUNG',
            model: 'SM-S918B',
            version: '14',
            abi: 'arm64-v8a',
            sdk: '34',
            display: {id: 0, width: 1080, height: 2340},
            phone: {imei: '1'},
            ram: 8,
        })
        router.handler()('', Buffer.from(wireutil.pack(ProbeMessage, {})))

        expect(send).toHaveBeenCalledTimes(1)
        const [channel, envelope] = send.mock.calls[0][0]
        expect(channel).toBe(wireutil.global)
        const identity = Any.unpack(Envelope.fromBinary(envelope).message!, DeviceIdentityMessage)
        expect(identity).toMatchObject({serial: 'R58', platform: 'Android', model: 'SM-S918B', sdk: '34', ram: '8'})
        expect(identity.display?.width).toBe(1080)
    })
})
