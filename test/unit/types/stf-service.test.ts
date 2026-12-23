import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {describe, expect, it} from 'vitest'
import protobuf from 'protobufjs'

const proto = protobuf.loadProtoFile(fileURLToPath(new URL('../../../vendor/STFService/wire.proto', import.meta.url))).build().jp.co.cyberagent.stf.proto

describe('Android service protobuf v5 contract', () => {
    it('encodes positional and object constructors identically', () => {
        const positional = new proto.DoTypeRequest('hello')
        const object = new proto.DoTypeRequest({text: 'hello'})
        expect(positional.encodeNB()).toEqual(object.encodeNB())
        const envelope = new proto.Envelope(123, proto.MessageType.DO_TYPE, positional.encodeNB())
        const decoded = proto.Envelope.decode(envelope.encodeNB())
        expect(decoded.id).toBe(123)
        expect(decoded.type).toBe(proto.MessageType.DO_TYPE)
        expect(proto.DoTypeRequest.decode(decoded.message).text).toBe('hello')
    })
    it('represents missing optional fields as null and preserves repeated fields', () => {
        const display = proto.GetDisplayResponse.decode(new proto.GetDisplayResponse({success: false}).encodeNB())
        expect(display.width).toBeNull()
        const response = proto.GetPropertiesResponse.decode(new proto.GetPropertiesResponse({success: true, properties: [{name: 'ro.product.model', value: 'Pixel'}]}).encodeNB())
        expect(response.properties).toHaveLength(1)
        expect(response.properties[0].value).toBe('Pixel')
    })
    it('keeps declarations reproducible from the checked-in schema', () => {
        const generated = new URL('../../../lib/types/stf-service.ts', import.meta.url)
        const before = readFileSync(generated, 'utf8')
        execFileSync(process.execPath, [fileURLToPath(new URL('../../../scripts/generate-service-types.mts', import.meta.url)), '--check'])
        expect(readFileSync(generated, 'utf8')).toBe(before)
    })
})
