import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {AddressInfo} from 'node:net'
import type {Server} from 'node:http'
import yargs from 'yargs'
import {createAuthApp} from '../../../../lib/units/auth/common.js'
import {mockStrategy} from '../../../../lib/units/auth/mock.js'
import {ldapStrategy} from '../../../../lib/units/auth/ldap.js'
import {oauth2Strategy} from '../../../../lib/units/auth/oauth2/index.js'
import * as authCli from '../../../../lib/cli/auth/index.js'

describe('auth unit with several login methods', () => {
    let server: Server
    let base: string

    beforeEach(async() => {
        const app = createAuthApp({
            supportUrl: 'http://support.test/',
            docsUrl: 'http://docs.test/',
            strategies: [
                mockStrategy({secret: 'secret', appUrl: 'http://app.test/', mock: {useBasicAuth: true, basicAuth: {username: 'u', password: 'p'}}}),
                ldapStrategy({secret: 'secret', appUrl: 'http://app.test/', ldap: {url: 'ldap://ldap.test', bind: {}, search: {dn: 'dc=test', objectClass: 'person', field: 'uid'}, username: {field: 'uid'}}}),
                oauth2Strategy({
                    secret: 'secret',
                    appUrl: 'http://app.test/',
                    oauth: {
                        authorizationURL: 'http://idp.test/authorize',
                        tokenURL: 'http://idp.test/token',
                        userinfoURL: 'http://idp.test/userinfo',
                        clientID: 'client',
                        clientSecret: 'client-secret',
                        callbackURL: 'http://app.test/auth/oauth/callback',
                        scope: ['openid']
                    }
                }),
            ],
        })
        server = app.listen(0)
        await new Promise(resolve => server.once('listening', resolve))
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    })

    afterEach(() => new Promise<void>(resolve => server.close(() => resolve())))

    it('lets the user pick a method at /auth/', async() => {
        for (const path of ['/auth', '/auth/']) {
            const res = await fetch(`${base}${path}`, {redirect: 'manual'})
            expect(res.status).toBe(200)
            const page = await res.text()
            expect(page).toContain('href="/auth/mock/"')
            expect(page).toContain('href="/auth/ldap/"')
            expect(page).toContain('href="/auth/oauth/"')
        }
    })

    it('keeps each method on its own paths', async() => {
        // The mock method's basic auth guards only the mock paths
        expect((await fetch(`${base}/auth/api/v1/mock`, {method: 'POST'})).status).toBe(401)
        const ldap = await fetch(`${base}/auth/api/v1/ldap`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json', Accept: 'application/json'},
            body: JSON.stringify({username: ''}),
        })
        expect(ldap.status).toBe(400)
        expect(((await ldap.json()) as any).error).toBe('ValidationError')
        // The OAuth login starts only under /auth/oauth
        const oauth = await fetch(`${base}/auth/oauth/`, {redirect: 'manual'})
        expect(oauth.headers.get('location')).toMatch(/^http:\/\/idp\.test\/authorize\?/)
        expect((await fetch(`${base}/auth/unknown/`, {redirect: 'manual'})).status).toBe(404)
    })

    it('answers the shared endpoints once', async() => {
        expect(await (await fetch(`${base}/auth/docs`)).json()).toEqual({success: true, docsUrl: 'http://docs.test/'})
    })
})

describe('stf auth', () => {
    const parse = (args: string[]) => new Promise<any>((resolve, reject) => {
        const parser = authCli.builder(yargs(args).exitProcess(false).fail((msg, err) => reject(err ?? new Error(msg))) as any)
        resolve(parser.parseSync())
    })

    it('takes several methods and their own options', async() => {
        const argv = await parse(['--strategy', 'mock,ldap', '--app-url', 'http://app', '--secret', 's',
            '--ldap-url', 'ldap://x', '--ldap-search-dn', 'dc=x', '--ldap-search-field', 'uid', '--ldap-username-field', 'cn'])
        expect(argv.strategy).toEqual(['mock', 'ldap'])
        expect(authCli.STRATEGIES.ldap.options(argv).ldap.url).toBe('ldap://x')
    })

    it('requires the options of the chosen methods only', async() => {
        await expect(parse(['--strategy', 'ldap', '--app-url', 'http://app', '--secret', 's']))
            .rejects.toThrow(/--strategy ldap needs --ldap-search-dn/)
        await expect(parse(['--strategy', 'mock', '--app-url', 'http://app', '--secret', 's'])).resolves.toBeTruthy()
        await expect(parse(['--strategy', 'kerberos', '--app-url', 'http://app', '--secret', 's']))
            .rejects.toThrow(/Unknown login method/)
    })

    it('refuses an open mock method in production, as auth-mock does', async() => {
        const argv = await parse(['--strategy', 'mock,ldap', '--app-url', 'http://app', '--secret', 's',
            '--ldap-url', 'ldap://x', '--ldap-search-dn', 'dc=x', '--ldap-search-field', 'uid', '--ldap-username-field', 'cn'])
        const env = process.env.NODE_ENV
        process.env.NODE_ENV = 'production'
        const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
            throw new Error(`exit ${code}`)
        }) as any)
        try {
            await expect(authCli.handler(argv)).rejects.toThrow('exit 1')
        }
        finally {
            exit.mockRestore()
            process.env.NODE_ENV = env
        }
    })
})
