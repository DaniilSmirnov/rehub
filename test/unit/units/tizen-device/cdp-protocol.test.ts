import {readFileSync} from 'node:fs'
import {describe, expect, it} from 'vitest'
import {isCdpProtocol} from '../../../../lib/units/tizen-device/plugins/cdp/protocol-validation.js'

describe('CDP protocol contract', () => {
    it('accepts the bundled protocol', () => {
        const protocol: unknown = JSON.parse(readFileSync(new URL('../../../../lib/units/tizen-device/plugins/cdp/protocol.json', import.meta.url), 'utf8'))
        expect(isCdpProtocol(protocol)).toBe(true)
    })
    it.each([
        null,
        {version: {major: 1, minor: '3'}, domains: []},
        {version: {major: '1', minor: '3'}, domains: [{domain: 'Runtime', commands: [{name: 'evaluate', parameters: [{name: 'expression', type: 'invalid'}]}]}]},
        {version: {major: '1', minor: '3'}, domains: [{domain: 'Runtime', commands: [], types: [{id: 'Value', type: 'object', properties: [{name: 1}]}]}]},
    ])('rejects malformed protocol definitions', value => {
        expect(isCdpProtocol(value)).toBe(false)
    })
})
