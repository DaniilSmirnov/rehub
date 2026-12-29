import {ADB_PUBLIC_KEY} from '../helpers/adb-key.ts'
import {expectFailure, expectSuccess} from '../helpers/checks.ts'
import {expect, randomString, test} from '../helpers/fixtures.ts'

test.describe('GET /user @smoke', () => {
    test('returns the calling user', async({users}) => {
        const user = await users.service()
        const body = expectSuccess(await user.api.GET('/user'), 200, 'User information')
        expect(body.user).toMatchObject({email: user.email, name: user.name, privilege: 'user'})
    })
})

test.describe('Own access tokens', () => {
    test('creates, finds and deletes a token', async({users}) => {
        const user = await users.service()
        const title = `token-${randomString()}`
        const created = expectSuccess(await user.api.POST('/user/accessTokens', {
            params: {query: {title, lifetime: 1}},
        }), 201, 'Created (access token)')
        const token = created.token!
        expect(token).toMatchObject({title, scope: 'full'})
        expect(token.expiresAt! - Date.now()).toBeGreaterThan(29 * 24 * 3600_000)

        const titles = expectSuccess(await user.api.GET('/user/accessTokens'))
        expect(titles.titles).toEqual(expect.arrayContaining(['serviceToken', title]))
        const full = expectSuccess(await user.api.GET('/user/fullAccessTokens'), 200, 'Access Tokens Information')
        expect(full.tokens?.map(listed => listed.id)).toContain(token.id)

        const byId = expectSuccess(await user.api.GET('/user/accessTokens/{id}', {params: {path: {id: token.id!}}}),
            200, 'Access Token Information')
        expect(byId.token).toMatchObject({id: token.id, title})
        // The JWT finds the token as well
        const byJwt = expectSuccess(await user.api.GET('/user/accessTokens/{id}', {params: {path: {id: token.jwt!}}}))
        expect(byJwt.token).toMatchObject({id: token.id})
        const byTitle = expectSuccess(await user.api.POST('/user/accessTokens/byTitle', {body: {title}}),
            200, 'Access Token Information')
        expect(byTitle.token).toMatchObject({id: token.id})

        expectSuccess(await user.api.DELETE('/user/accessTokens/{id}', {params: {path: {id: token.id!}}}),
            200, 'Deleted (access token)')
        expectFailure(await user.api.GET('/user/accessTokens/{id}', {params: {path: {id: token.id!}}}),
            404, 'Not Found (access token)')
        expectFailure(await user.api.DELETE('/user/accessTokens/{id}', {params: {path: {id: token.id!}}}),
            404, 'Not Found (access token)')
        expectFailure(await user.api.POST('/user/accessTokens/byTitle', {body: {title}}), 404, 'Not Found (access token)')
    })

    test('does not show the token of another user', async({admin, users}) => {
        const user = await users.service()
        const created = expectSuccess(await admin.POST('/user/accessTokens', {params: {query: {title: randomString()}}}), 201)
        const id = created.token!.id!
        try {
            expectFailure(await user.api.GET('/user/accessTokens/{id}', {params: {path: {id}}}), 404, 'Not Found (access token)')
            expectFailure(await user.api.DELETE('/user/accessTokens/{id}', {params: {path: {id}}}), 404, 'Not Found (access token)')
        }
        finally {
            expectSuccess(await admin.DELETE('/user/accessTokens/{id}', {params: {path: {id}}}))
        }
    })

    test('deletes all own tokens', async({users}) => {
        const user = await users.service()
        expectSuccess(await user.api.POST('/user/accessTokens', {params: {query: {title: randomString()}}}), 201)
        // The service token goes too, but the user's client keeps working until the check cache expires;
        // a new user is used for the second, empty, call
        expectSuccess(await user.api.DELETE('/user/accessTokens'), 200, 'Deleted (access tokens)')
        const other = await users.service()
        expectSuccess(await other.api.DELETE('/user/accessTokens'), 200, 'Deleted (access tokens)')
    })

    test('a token of a regular user has nothing to delete', async({admin, users, clientFor}) => {
        // A user who signs in has no tokens; an admin-made token for them is the only one
        const user = await users.regular()
        const created = expectSuccess(await admin.POST('/users/{email}/accessTokens', {
            params: {path: {email: user.email}, query: {title: randomString()}},
        }), 201)
        const api = clientFor(created.token!.jwt!)
        expectSuccess(await api.DELETE('/user/accessTokens'), 200, 'Deleted (access tokens)')
        expectSuccess(await admin.DELETE('/users/{email}/accessTokens', {params: {path: {email: user.email}}}),
            200, 'Unchanged (access tokens)')
    })

    test('finding a token needs a title', async({users}) => {
        const user = await users.service()
        expectFailure(await user.api.POST('/user/accessTokens/byTitle', {body: {title: ''}}), 404, 'Not Found (access token)')
    })
})

test.describe('Access tokens of a user, for admins', () => {
    test('creates, lists, reads and deletes the tokens of a user', async({admin, users}) => {
        const user = await users.regular()
        const title = `admin-made-${randomString()}`
        const created = expectSuccess(await admin.POST('/users/{email}/accessTokens', {
            params: {path: {email: user.email}, query: {title, scope: 'read'}},
        }), 201, 'Created (access token)')
        const id = created.token!.id!
        expect(created.token).toMatchObject({title, scope: 'read'})

        // Titles only, as GET /user/accessTokens answers: not the tokens the spec describes
        const titles = expectSuccess(await admin.GET('/users/{email}/accessTokens', {params: {path: {email: user.email}}}))
        expect((titles as unknown as {titles: string[]}).titles).toEqual([title])
        const one = expectSuccess(await admin.GET('/users/{email}/accessTokens/{id}', {
            params: {path: {email: user.email, id}},
        }), 200, 'Access Token Information')
        expect(one.token).toMatchObject({id, title})

        expectSuccess(await admin.DELETE('/users/{email}/accessTokens/{id}', {params: {path: {email: user.email, id}}}),
            200, 'Deleted (access token)')
        expectFailure(await admin.GET('/users/{email}/accessTokens/{id}', {params: {path: {email: user.email, id}}}),
            404, 'Not Found (access token)')

        expectSuccess(await admin.POST('/users/{email}/accessTokens', {
            params: {path: {email: user.email}, query: {title: randomString()}},
        }), 201)
        expectSuccess(await admin.DELETE('/users/{email}/accessTokens', {params: {path: {email: user.email}}}),
            200, 'Deleted (access tokens)')
        const none = expectSuccess(await admin.GET('/users/{email}/accessTokens', {params: {path: {email: user.email}}}))
        expect((none as unknown as {titles: string[]}).titles).toEqual([])
    })

    test('answers 404 for an unknown user', async({admin}) => {
        const email = 'nobody@test.com'
        for (const result of [
            await admin.GET('/users/{email}/accessTokens', {params: {path: {email}}}),
            await admin.POST('/users/{email}/accessTokens', {params: {path: {email}, query: {title: 'x'}}}),
            await admin.DELETE('/users/{email}/accessTokens', {params: {path: {email}}}),
            await admin.GET('/users/{email}/accessTokens/{id}', {params: {path: {email, id: 'x'}}}),
            await admin.DELETE('/users/{email}/accessTokens/{id}', {params: {path: {email, id: 'x'}}}),
        ]) {
            expectFailure(result, 404, 'Not Found (user)')
        }
    })
})

test.describe('ADB public keys', () => {
    test('adds a key and removes it', async({users}) => {
        const user = await users.service()
        const added = expectSuccess(await user.api.POST('/user/adbPublicKeys', {
            body: {publickey: ADB_PUBLIC_KEY, title: 'laptop'},
        }))
        const fingerprint = (added as {fingerprint?: string}).fingerprint!
        expect(fingerprint).toMatch(/^([0-9a-f]{2}:){15}[0-9a-f]{2}$/)
        // Adding it again changes nothing
        expectSuccess(await user.api.POST('/user/adbPublicKeys', {body: {publickey: ADB_PUBLIC_KEY}}))
        const me = expectSuccess(await user.api.GET('/user'))
        expect(me.user?.adbKeys).toEqual([expect.objectContaining({title: 'laptop', fingerprint})])

        const removed = await user.api.DELETE('/user/adbPublicKeys', {body: {fingerprint}})
        expect(removed.response.status).toBe(200)
        expect(removed.data).toMatchObject({success: true, message: `Key with fingerprint ${fingerprint} was deleted`})
        expect(expectSuccess(await user.api.GET('/user')).user?.adbKeys).toEqual([])
    })

    test('refuses a key that is not an ADB key', async({users}) => {
        const user = await users.service()
        expectFailure(await user.api.POST('/user/adbPublicKeys', {body: {publickey: 'ssh-rsa AAAA not-a-key'}}),
            400, 'Invalid ADB public key')
    })
})
