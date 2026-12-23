import {describe, expect, it} from 'vitest'
import {checkMockAuth} from '../../../../lib/units/auth/mock-guard.js'

describe('checkMockAuth', () => {
    it('warns but allows an open mock outside production', () => {
        const result = checkMockAuth({nodeEnv: 'development'})
        expect(result.error).toBeUndefined()
        expect(result.warning).toMatch(/any user/)
    })

    it('refuses an open mock when NODE_ENV is production', () => {
        expect(checkMockAuth({nodeEnv: 'production'}).error).toMatch(/NODE_ENV is production/)
    })

    it('allows a mock behind basic auth in production', () => {
        const result = checkMockAuth({
            nodeEnv: 'production',
            useBasicAuth: true,
            basicAuthUsername: 'admin',
            basicAuthPassword: 'secret'
        })
        expect(result.error).toBeUndefined()
        expect(result.warning).toMatch(/basic auth/)
    })

    it('refuses basic auth without credentials', () => {
        expect(checkMockAuth({useBasicAuth: true, basicAuthUsername: 'admin'}).error)
            .toMatch(/--basic-auth-password/)
    })
})
