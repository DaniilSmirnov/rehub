import {expectRejected, expectSuccess, expectValidationError} from '../helpers/checks.ts'
import {apiClient} from '../helpers/client.ts'
import {SERVICE_USER_SECRET} from '../helpers/env.ts'
import {expect, randomString, test} from '../helpers/fixtures.ts'

test.describe('Token authentication @smoke', () => {
    test('a Bearer JWT authenticates', async({admin}) => {
        expectSuccess(await admin.GET('/users'), 200, 'Users Information')
    })

    test('a Bearer access token id (legacy) authenticates', async({admin, clientFor}) => {
        const created = expectSuccess(await admin.POST('/user/accessTokens', {
            params: {query: {title: randomString()}},
        }), 201, 'Created (access token)')
        const legacy = clientFor(created.token!.id!)
        expectSuccess(await legacy.GET('/users'), 200, 'Users Information')
        expectSuccess(await admin.DELETE('/user/accessTokens/{id}', {
            params: {path: {id: created.token!.id!}},
        }), 200, 'Deleted (access token)')
    })

    test('an unknown token is refused', async({badToken}) => {
        expectRejected(await badToken.GET('/users'), 401, 'Unknown token')
    })

    test('no credentials are refused', async({anonymous}) => {
        expectRejected(await anonymous.GET('/users'), 401, 'Requires Authentication')
    })

    test('a header in another format than Bearer is refused', async() => {
        expectRejected(await apiClient(undefined, {Authorization: 'Basic abc'}).GET('/users'), 401,
            'Authorization header should be in "Bearer $AUTH_TOKEN" format')
        expectRejected(await apiClient(undefined, {Authorization: 'Bearer'}).GET('/users'), 401, 'No Credentials')
    })

    test('the Internal header alone does not authenticate', async() => {
        // Units talk to each other with it; from outside, the Authorization header is required first
        expectRejected(await apiClient(undefined, {Internal: 'Internal abc'}).GET('/users'), 401, 'Requires Authentication')
    })

    test('a deleted access token is revoked', async({users, clientFor}) => {
        const user = await users.service()
        const created = expectSuccess(await user.api.POST('/user/accessTokens', {
            params: {query: {title: randomString()}},
        }), 201)
        // Checks of a token are cached for a while: delete it before its first use
        expectSuccess(await user.api.DELETE('/user/accessTokens/{id}', {
            params: {path: {id: created.token!.id!}},
        }), 200, 'Deleted (access token)')
        const token = clientFor(created.token!.jwt!)
        expectRejected(await token.GET('/user'), 401, 'Revoked token')
    })
})

test.describe('Admin privileges @smoke', () => {
    test('admin-only operations refuse regular users', async({users}) => {
        const user = await users.service()
        expectRejected(await user.api.POST('/users/service/{email}', {
            params: {path: {email: 'test@test.com'}, query: {name: 'test', secret: 'secret'}},
        }), 403, 'Forbidden: privileged operation (admin)')
    })

    test('the admin checks inside handlers refuse regular users', async({users}) => {
        // A browser session of a user is not stopped by the admin tag: the handlers check again
        const user = await users.service()
        for (const result of [
            await user.api.GET('/metrics', {parseAs: 'text'}),
            await user.api.GET('/audit'),
            await user.api.GET('/stats/usage'),
        ]) {
            expect(result.response.status).toBe(403)
        }
    })
})

test.describe('Token scopes', () => {
    test('a read token only reads', async({users, clientFor}) => {
        const user = await users.service()
        const created = expectSuccess(await user.api.POST('/user/accessTokens', {
            params: {query: {title: randomString(), scope: 'read'}},
        }), 201)
        expect(created.token).toMatchObject({scope: 'read'})
        const reader = clientFor(created.token!.jwt!)
        expectSuccess(await reader.GET('/user'))
        expectRejected(await reader.POST('/groups', {body: {}}), 403,
            'Forbidden: the token scope "read" does not allow this operation')
        // No scope but full may read access tokens
        expectRejected(await reader.GET('/user/accessTokens'), 403,
            'Forbidden: the token scope "read" does not allow this operation')
    })

    test('a devices token of an admin acts as a user', async({users, clientFor}) => {
        const user = await users.service({admin: true})
        const created = expectSuccess(await user.api.POST('/user/accessTokens', {
            params: {query: {title: randomString(), scope: 'devices'}},
        }), 201)
        const devices = clientFor(created.token!.jwt!)
        expectSuccess(await devices.GET('/devices', {params: {query: {fields: 'serial'}}}), 200, 'Devices Information')
        expectSuccess(await devices.GET('/user'))
        expectRejected(await devices.GET('/users'), 403,
            'Forbidden: the token scope "devices" does not allow this operation')
        expectRejected(await devices.GET('/teams'), 403,
            'Forbidden: the token scope "devices" does not allow this operation')
    })

    test('an unknown scope is refused', async({admin}) => {
        expectValidationError(await admin.POST('/user/accessTokens', {
            // Not one of the scopes the spec lists, on purpose
            params: {query: {title: randomString(), scope: 'everything' as 'full'}},
        }), 'scope', 'must be equal to one of the allowed values')
    })
})

test('service users need the right secret', async({admin, users}) => {
    const user = users.random()
    users.track(user.email)
    const created = expectSuccess(await admin.POST('/users/service/{email}', {
        params: {path: {email: user.email}, query: {name: user.name, secret: SERVICE_USER_SECRET}},
    }), 201)
    expect(created.serviceUserInfo).toMatchObject({email: user.email})
})

// The server signs with its own secret: none has to travel in the URL
test('service users need no secret in the request', async({admin, users, clientFor}) => {
    const user = users.random()
    users.track(user.email)
    const created = expectSuccess(await admin.POST('/users/service/{email}', {
        params: {path: {email: user.email}, query: {name: user.name}},
    }), 201)
    expect(created.serviceUserInfo).toMatchObject({email: user.email})
    const token = clientFor((created.serviceUserInfo as {token: string}).token)
    expectSuccess(await token.GET('/user'), 200)
})

test('a wrong secret is refused', async({admin, users}) => {
    const user = users.random()
    const result = await admin.POST('/users/service/{email}', {
        params: {path: {email: user.email}, query: {name: user.name, secret: 'not the server secret'}},
    })
    expectRejected(result, 400)
    expect((result.error as {description?: string}).description).toBe('Bad Request (secret does not match the server secret)')
})
