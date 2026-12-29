import {describe, expect, it} from 'vitest'
import {optionalNonnegativeNumber} from '../../../../lib/units/api/types.js'

describe('optionalNonnegativeNumber', () => {
    it('reads a number express-openapi has already coerced', () => {
        expect(optionalNonnegativeNumber(3, 'number')).toBe(3)
        expect(optionalNonnegativeNumber(0, 'number')).toBe(0)
    })
    it('reads a number given as a string', () => {
        expect(optionalNonnegativeNumber('42', 'duration')).toBe(42)
    })
    it('leaves a missing value undefined', () => {
        expect(optionalNonnegativeNumber(undefined, 'number')).toBeUndefined()
    })
    it('refuses blank, negative and non-numeric values with a 400', () => {
        for (const value of ['', ' ', '-1', 'abc', -1, Number.NaN]) {
            expect(() => optionalNonnegativeNumber(value, 'number')).toThrow(expect.objectContaining({status: 400}))
        }
    })
})
