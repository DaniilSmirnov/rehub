import {describe, expect, it} from 'vitest'
import Replicator from '../../../../lib/units/tizen-device/plugins/webinspector/Replicator.js'

describe('Replicator', () => {
    it('round trips escaped keys, values and circular references', () => {
        const replicator = new Replicator()
        const source: Record<string, unknown> = {'@t': 'literal', '@r': 'literal', val: 'preserved'}
        source.self = source
        const copy = replicator.decode(replicator.encode(source))
        expect(copy).toMatchObject({'@t': 'literal', '@r': 'literal', val: 'preserved'})
        expect(typeof copy).toBe('object')
        if (typeof copy !== 'object' || !copy) {throw new Error('Expected object')}
        expect(Reflect.get(copy, 'self')).toBe(copy)
    })
    it('round trips dates, errors and numeric typed arrays', () => {
        const replicator = new Replicator()
        for (const value of [new Date(1234), new TypeError('example'), new Uint16Array([0, 65535])]) {
            const copy = replicator.decode(replicator.encode(value))
            expect(copy).toEqual(value)
            expect(copy?.constructor).toBe(value.constructor)
        }
    })
    it('restores transformed self references without changing a val property', () => {
        const replicator = new Replicator()
        const source = new Map<unknown, unknown>()
        source.set('self', source)
        const copy = replicator.decode(replicator.encode(source))
        expect(copy).toBeInstanceOf(Map)
        if (!(copy instanceof Map)) {throw new Error('Expected Map')}
        expect(copy.get('self')).toBe(copy)
    })
    it('rejects non-array reference tables', () => {
        expect(() => new Replicator().decode('{}')).toThrow('references must be an array')
    })
    it('uses a known error constructor for unrecognized names', () => {
        const encoded = JSON.stringify([{'@t': '[[Error]]', data: {name: 'Object', message: 'example'}}])
        const value = new Replicator().decode(encoded)
        expect(value).toBeInstanceOf(Error)
        expect(value).toHaveProperty('message', 'example')
    })
})
