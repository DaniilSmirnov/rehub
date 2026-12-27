import {describe, expect, it} from 'vitest'
import {checkSecret} from '../../../lib/cli/secret-guard.js'

describe('checkSecret', () => {
    it.each(['kute kittykat', 'nosecret', 'secret', 'short'])('refuses %s in production', secret => {
        expect(checkSecret(secret, 'production').error).toMatch(/well-known or short/)
        expect(checkSecret(secret, 'development')).toMatchObject({warning: expect.any(String)})
        expect(checkSecret(secret).error).toBeUndefined()
    })

    it('accepts a generated secret', () => {
        expect(checkSecret('3f9a1c0e8b7d6a5f4e3d2c1b0a9f8e7d', 'production')).toEqual({})
    })

    it('says nothing for a command that takes no secret', () => {
        expect(checkSecret(undefined, 'production')).toEqual({})
    })
})
