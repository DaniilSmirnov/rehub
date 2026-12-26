import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import type {AddressInfo} from 'node:net'
import type {Server} from 'node:http'
import {createApp} from '../../../../lib/units/auth/oauth2/index.js'

describe('OAuth 2.0 auth unit', () => {
    let server: Server
    let base: string

    beforeEach(async() => {
        const app = createApp({
            secret: 'secret',
            appUrl: 'http://app.test/',
            docsUrl: 'http://docs.test/',
            oauth: {
                authorizationURL: 'http://idp.test/authorize',
                tokenURL: 'http://idp.test/token',
                userinfoURL: 'http://idp.test/userinfo',
                clientID: 'client',
                clientSecret: 'client-secret',
                callbackURL: 'http://app.test/auth/oauth/callback',
                scope: ['openid']
            }
        })
        server = app.listen(0)
        await new Promise(resolve => server.once('listening', resolve))
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    })

    afterEach(() => new Promise<void>(resolve => server.close(() => resolve())))

    // The UI asks for it on every page: it must not start a login
    it('answers /auth/docs without going to the identity provider', async() => {
        const res = await fetch(`${base}/auth/docs`, {redirect: 'manual'})

        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({success: true, docsUrl: 'http://docs.test/'})
    })

    it('still sends a login to the identity provider', async() => {
        const res = await fetch(`${base}/auth/oauth/`, {redirect: 'manual'})

        expect(res.status).toBe(302)
        expect(res.headers.get('location')).toMatch(/^http:\/\/idp\.test\/authorize\?/)
    })

    // Login CSRF: a callback must bring back the state its own browser was given
    it('gives the login a state and keeps it in a cookie', async() => {
        const res = await fetch(`${base}/auth/oauth/`, {redirect: 'manual'})
        const state = new URL(res.headers.get('location') ?? '').searchParams.get('state')
        expect(state).toMatch(/^[\w-]{20,}$/)
        expect(res.headers.get('set-cookie')).toContain(`oauth2-state=${state}`)
        expect(res.headers.get('set-cookie')).toMatch(/HttpOnly/i)
    })

    it.each([
        ['no state', '', ''],
        ['a state without the cookie', 'state=abc', ''],
        ['a state that is not the cookie', 'state=abc', 'oauth2-state=xyz'],
    ])('refuses a callback with %s', async(_name, query, cookie) => {
        const res = await fetch(`${base}/auth/oauth/callback?code=attacker&${query}`, {
            redirect: 'manual', headers: cookie ? {cookie} : {}
        })
        expect(res.status).toBe(302)
        expect(res.headers.get('location')).toBe('/auth/oauth/')
    })
})
