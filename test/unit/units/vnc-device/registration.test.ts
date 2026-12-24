import {describe, expect, it, vi} from 'vitest'
import {Envelope, DeviceIntroductionMessage, DeviceIdentityMessage, DeviceRegisteredMessage,
    DevicePresentMessage, DeviceReadyMessage, ProbeMessage} from '../../../../lib/wire/wire.js'
import {Any} from '../../../../lib/wire/google/protobuf/any.js'
import type {IMessageType} from '@protobuf-ts/runtime'

vi.mock('../../../../lib/units/base-device/support/transport.js', () => ({default: {consume() {}}}))
vi.mock('../../../../lib/units/base-device/support/router.js', () => ({default: {consume() {}}}))
const infoPlugin = (await import('../../../../lib/units/vnc-device/plugins/info/index.js')).default
const soloPlugin = (await import('../../../../lib/units/vnc-device/plugins/solo.js')).default

/** Decode the message of one `transport.send([channel, envelope])` call. */
function unpack<T extends object>(call: [unknown[]] | undefined, type: IMessageType<T>): T {
    const envelope = Envelope.fromBinary(call?.[0][1] as Uint8Array)
    if (!envelope.message) {
        throw new Error('the envelope carries no message')
    }
    return Any.unpack(envelope.message, type)
}

it('registers a generic device before announcing identity, presence and readiness', async() => {
    const options = {serial: 'desktop-1', provider: 'lab', deviceName: 'Linux workstation',
        deviceOs: 'Linux', publicIp: 'hub.local', screenPort: 7409,
        screenWsUrlPattern: 'wss://${publicIp}/screen/${provider}/${serial}/${publicPort}'}
    const transport = {send: vi.fn<(frames: unknown[]) => void>()}
    const handlers = new Map<unknown, () => void>()
    const router = {on: (type: unknown, handler: () => void) => handlers.set(type, handler)}
    /** Deliver a message of `type` to the handler the plugin registered for it. */
    const receive = (type: unknown) => {
        const handler = handlers.get(type)
        if (!handler) {
            throw new Error('no handler is registered for this message')
        }
        handler()
    }
    const info = await infoPlugin.invoke(options, transport)
    const solo = await soloPlugin.invoke(options, transport, router, info)
    solo.poke()
    expect(transport.send).toHaveBeenCalledTimes(1)
    const introduction = unpack(transport.send.mock.calls[0], DeviceIntroductionMessage)
    expect(introduction).toMatchObject({serial: 'desktop-1', deviceType: 'VNC',
        provider: {name: 'lab', channel: solo.channel}})
    receive(DeviceRegisteredMessage)
    const identity = unpack(transport.send.mock.calls[1], DeviceIdentityMessage)
    expect(identity).toMatchObject({platform: 'Linux', manufacturer: 'VNC', model: 'Linux workstation',
        display: {width: 1, height: 1, url: 'wss://hub.local/screen/lab/desktop-1/7409'}})
    expect(unpack(transport.send.mock.calls[2], DevicePresentMessage).serial).toBe('desktop-1')
    expect(unpack(transport.send.mock.calls[3], DeviceReadyMessage).channel).toBe(solo.channel)
    Object.assign(info.display, {width: 1920, height: 1080})
    receive(ProbeMessage)
    expect(unpack(transport.send.mock.calls[4], DeviceIdentityMessage).display)
        .toMatchObject({width: 1920, height: 1080})
})
