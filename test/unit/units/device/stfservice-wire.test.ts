import {describe, expect, it} from 'vitest'
import {
    BatteryEvent,
    ClipboardType,
    Envelope,
    GetDisplayResponse,
    KeyEvent,
    KeyEventRequest,
    MessageType,
    RingerMode,
    SetClipboardRequest,
    SetRotationRequest,
    SetWakeLockRequest,
} from '../../../../lib/units/device/resources/stfservice/wire.js'

// STFService speaks proto2 over the wire; these bytes are what the agent and the service on
// the device expect, written out by hand from vendor/STFService/wire.proto
describe('STFService wire', () => {
    it('encodes a service request in an envelope with its id', () => {
        const message = SetRotationRequest.toBinary({rotation: 1, lock: true})
        expect([...message]).toEqual([0x08, 0x01, 0x10, 0x01])
        const envelope = Envelope.toBinary({id: 5, type: MessageType.SET_ROTATION, message})
        expect([...envelope]).toEqual([0x08, 0x05, 0x10, 0x0c, 0x1a, 0x04, 0x08, 0x01, 0x10, 0x01])
    })

    it('writes required fields even at their default value, as Java protobuf requires them', () => {
        expect([...SetRotationRequest.toBinary({rotation: 0, lock: false})]).toEqual([0x08, 0x00, 0x10, 0x00])
        expect([...KeyEventRequest.toBinary(KeyEventRequest.create({event: KeyEvent.DOWN, keyCode: 0}))])
            .toEqual([0x08, 0x00, 0x10, 0x00])
        expect([...SetWakeLockRequest.toBinary({enabled: false})]).toEqual([0x08, 0x00])
        // Optional fields stay out when unset
        expect([...SetClipboardRequest.toBinary(SetClipboardRequest.create({type: ClipboardType.TEXT}))]).toEqual([0x08, 0x01])
    })

    it('leaves the id out of an agent command', () => {
        const message = KeyEventRequest.toBinary(KeyEventRequest.create({event: KeyEvent.PRESS, keyCode: 29, ctrlKey: true}))
        expect([...message]).toEqual([0x08, 0x02, 0x10, 0x1d, 0x20, 0x01])
        const envelope = Envelope.toBinary({type: MessageType.DO_KEYEVENT, message})
        expect([...envelope.subarray(0, 2)]).toEqual([0x10, 0x02])
    })

    it('decodes events and responses from the device', () => {
        const battery = BatteryEvent.toBinary(BatteryEvent.create({
            status: 'charging', health: 'good', source: 'usb', level: 80, scale: 100, temp: 31.5, voltage: 4.1,
        }))
        const envelope = Envelope.fromBinary(Envelope.toBinary({type: MessageType.EVENT_BATTERY, message: battery}))
        expect(envelope.id).toBeUndefined()
        expect(BatteryEvent.fromBinary(envelope.message)).toMatchObject({level: 80, temp: 31.5, source: 'usb'})

        // A response with only the required field set leaves the optional ones undefined
        expect(GetDisplayResponse.fromBinary(new Uint8Array([0x08, 0x00]))).toEqual({success: false})
    })

    it('names ringer modes as the device reports them', () => {
        expect(RingerMode[2]).toBe('NORMAL')
        expect(RingerMode[0]).toBe('SILENT')
    })
})

describe('proto2-required', () => {
    it('drops only the default-value check of required fields', async() => {
        const {writeRequiredFields} = await import('../../../../scripts/proto2-required.js')
        const source = [
            '        /* required bool enabled = 1; */',
            '        if (message.enabled !== false)',
            '            writer.tag(1, WireType.Varint).bool(message.enabled);',
            '        /* optional string text = 2; */',
            '        if (message.text !== undefined)',
            '            writer.tag(2, WireType.LengthDelimited).string(message.text);',
        ].join('\n')
        expect(writeRequiredFields(source).split('\n')).toEqual([
            '        /* required bool enabled = 1; */',
            '        writer.tag(1, WireType.Varint).bool(message.enabled);',
            '        /* optional string text = 2; */',
            '        if (message.text !== undefined)',
            '            writer.tag(2, WireType.LengthDelimited).string(message.text);',
        ])
    })
})
