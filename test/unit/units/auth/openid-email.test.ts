import {describe, expect, it} from 'vitest'
import {openidEmail} from '../../../../lib/units/auth/openid.js'

describe('openidEmail', () => {
    it('signs in a verified address', () => {
        expect(openidEmail({email: 'a@corp.example', email_verified: true})).toBe('a@corp.example')
        expect(openidEmail({email: 'a@corp.example', email_verified: 'true'})).toBe('a@corp.example')
    })

    it('refuses an unverified or missing address', () => {
        expect(openidEmail({email: 'admin@corp.example', email_verified: false})).toBeNull()
        expect(openidEmail({email: 'admin@corp.example', email_verified: 'false'}, 'corp.example')).toBeNull()
        expect(openidEmail({email_verified: true})).toBeNull()
    })

    it('trusts a provider that sends no email_verified only within the allowed domain', () => {
        expect(openidEmail({email: 'a@corp.example'})).toBeNull()
        expect(openidEmail({email: 'a@corp.example'}, 'corp.example')).toBe('a@corp.example')
        expect(openidEmail({email: 'a@evil.example'}, 'corp.example')).toBeNull()
    })

    it('keeps verified addresses to the allowed domain', () => {
        expect(openidEmail({email: 'a@evil.example', email_verified: true}, 'corp.example')).toBeNull()
        expect(openidEmail({email: 'a@team.corp.example', email_verified: true}, 'corp.example')).toBe('a@team.corp.example')
    })
})
