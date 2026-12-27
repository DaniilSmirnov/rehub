import {beforeEach, describe, expect, it, vi} from 'vitest'

vi.mock('../../../../lib/db/api.js', () => ({
    default: {
        loadDeviceBySerial: vi.fn(),
        loadUser: vi.fn(),
        loadAccessTokenById: vi.fn(),
        saveUserAfterLogin: vi.fn()
    }
}))

import dbapi from '../../../../lib/db/api.js'
import * as jwtutil from '../../../../lib/util/jwtutil.js'
import {accessTokenAuth} from '../../../../lib/units/api/helpers/securityHandlers.js'
import type {Document, WithId} from 'mongodb'
import type {DeviceDocument, UserDocument} from '../../../../lib/db/documents.js'
import {partial} from '../../support/partial.js'

const secret = 'secret'
const user = partial<WithId<UserDocument>>({email: 'owner@example.com', name: 'Owner', privilege: 'user'})

describe('accessTokenAuth', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.mocked(dbapi.loadDeviceBySerial).mockResolvedValue(partial<WithId<DeviceDocument>>({serial: 'S1', owner: user}))
        vi.mocked(dbapi.loadUser).mockResolvedValue(user)
    })

    // Anyone can send these headers: they used to log in as the device owner
    it('rejects a request that only names a device and a channel', async() => {
        const req: any = {headers: {channel: 'any', device: 'S1'}, options: {secret}}

        await expect(accessTokenAuth(req)).rejects.toMatchObject({status: 401})
        expect(req.internalJwt).toBeUndefined()
        expect(dbapi.loadDeviceBySerial).not.toHaveBeenCalled()
    })

    // How a device reads a file from storage
    it('accepts a device request that carries the user token', async() => {
        const jwt = jwtutil.encode({payload: {email: user.email, name: user.name}, secret})
        const req: any = {
            headers: {channel: 'any', device: 'S1', authorization: `Bearer ${jwt}`},
            options: {secret}
        }

        await expect(accessTokenAuth(req)).resolves.toBe(true)
        expect(req.user).toBe(user)
        expect(req.internalJwt).toBe(jwt)
    })
    it.each(['authorization', 'internal'])('rejects a watch token supplied through %s', async (header) => {
        const jwt = jwtutil.encode({payload: {email: user.email, watch: 'S1'}, secret})
        const req: any = {headers: {[header]: `${header === 'internal' ? 'Internal' : 'Bearer'} ${jwt}`}, options: {secret}}
        await expect(accessTokenAuth(req)).rejects.toMatchObject({status: 401})
        expect(dbapi.loadUser).not.toHaveBeenCalled()
    })

    it('rejects revoked tokens through the internal header too', async () => {
        vi.mocked(dbapi.loadAccessTokenById).mockResolvedValue(null)
        const jwt = jwtutil.encode({payload: {email: user.email, jti: 'revoked-internal'}, secret})
        await expect(accessTokenAuth({headers: {internal: `Internal ${jwt}`}, options: {secret}}))
            .rejects.toMatchObject({status: 401, message: 'Revoked token'})
    })

    it('accepts a legacy token id looked up in the database', async () => {
        const jwt = jwtutil.encode({payload: {email: user.email}, secret})
        vi.mocked(dbapi.loadAccessTokenById).mockResolvedValue(partial<WithId<Document>>({jwt}))
        const req: any = {headers: {authorization: 'Bearer legacy-id'}, options: {secret}}
        await expect(accessTokenAuth(req)).resolves.toBe(true)
        expect(req.user).toBe(user)
        expect(req.internalJwt).toBe(jwt)
    })

    // The app-wide pass and the per-operation pass see the same request
    it('reads the user once for both passes over one request', async () => {
        const jwt = jwtutil.encode({payload: {email: user.email}, secret})
        const req: any = {headers: {authorization: `Bearer ${jwt}`}, options: {secret}}
        await accessTokenAuth(req, {checkScope: false})
        await accessTokenAuth(req)
        expect(dbapi.loadUser).toHaveBeenCalledTimes(1)
        expect(req.user).toBe(user)
    })

    it('still checks the operation on the second pass', async () => {
        const jwt = jwtutil.encode({payload: {email: user.email}, secret})
        const req: any = {headers: {authorization: `Bearer ${jwt}`}, options: {secret}}
        await accessTokenAuth(req, {checkScope: false})
        req.operationDoc = {tags: ['admin']}
        await expect(accessTokenAuth(req)).rejects.toMatchObject({status: 403})
    })

    // One failed first-login upsert used to be awaited by every later request
    it('lets later logins through after a failed user upsert', async () => {
        vi.mocked(dbapi.loadUser).mockResolvedValueOnce(null)
        vi.mocked(dbapi.saveUserAfterLogin).mockRejectedValueOnce(new Error('connection reset'))
        const first = jwtutil.encode({payload: {email: 'new@example.com'}, secret})
        await expect(accessTokenAuth({headers: {authorization: `Bearer ${first}`}, options: {secret}}))
            .rejects.toThrow('connection reset')

        const jwt = jwtutil.encode({payload: {email: user.email}, secret})
        await expect(accessTokenAuth({headers: {authorization: `Bearer ${jwt}`}, options: {secret}})).resolves.toBe(true)
    })

    it('denies admin operations to ordinary users', async () => {
        const jwt = jwtutil.encode({payload: {email: user.email}, secret})
        await expect(accessTokenAuth({headers: {authorization: `Bearer ${jwt}`}, options: {secret}, operationDoc: {tags: ['admin']}}))
            .rejects.toMatchObject({status: 403})
    })

})

describe('accessTokenAuth with token scopes', () => {
    const admin = partial<WithId<UserDocument>>({email: 'admin@example.com', name: 'Admin', privilege: 'admin'})
    beforeEach(() => {
        vi.clearAllMocks()
        vi.mocked(dbapi.loadUser).mockResolvedValue(admin)
        vi.mocked(dbapi.loadAccessTokenById).mockResolvedValue(partial<WithId<Document>>({id: 'x'}))
    })
    const request = (scope: string | undefined, method: string, path: string, tags: string[]) => ({
        headers: {authorization: `Bearer ${jwtutil.encode({payload: {email: admin.email, name: admin.name, jti: 'id', ...(scope && {scope})}, secret})}`},
        options: {secret},
        method,
        path: `/api/v1${path}`,
        operationDoc: {tags},
        user: undefined as unknown
    })
    const privilegeOf = (user: unknown) => (user as Partial<UserDocument> | undefined)?.privilege

    it('lets a token without a scope do admin operations as before', async() => {
        const req = request(undefined, 'DELETE', '/users/a@b', ['admin'])
        await expect(accessTokenAuth(req)).resolves.toBe(true)
        expect(privilegeOf(req.user)).toBe('admin')
    })

    it('refuses writes with a read token', async() => {
        await expect(accessTokenAuth(request('read', 'POST', '/user/devices', ['user'])))
            .rejects.toMatchObject({status: 403})
        await expect(accessTokenAuth(request('read', 'GET', '/devices', ['devices']))).resolves.toBe(true)
    })

    it('lets a devices token book devices but never act as admin', async() => {
        const req = request('devices', 'POST', '/user/devices', ['user'])
        await expect(accessTokenAuth(req)).resolves.toBe(true)
        expect(privilegeOf(req.user)).toBe('user')
        await expect(accessTokenAuth(request('devices', 'PUT', '/devices/s1', ['admin'])))
            .rejects.toMatchObject({status: 403})
        await expect(accessTokenAuth(request('devices', 'GET', '/user/fullAccessTokens', ['user'])))
            .rejects.toMatchObject({status: 403})
    })

    it('leaves the scope to the per-operation pass when asked to', async() => {
        // The app-wide middleware runs before routing: no operationDoc, so no tags to judge by
        const req = {...request('devices', 'GET', '/devices', []), operationDoc: undefined}
        await expect(accessTokenAuth(req)).rejects.toMatchObject({status: 403})
        await expect(accessTokenAuth(req, {checkScope: false})).resolves.toBe(true)
    })
})

// The internal header takes the same user tokens; it used to skip the scope check
describe('accessTokenAuth with a scoped token in the internal header', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.mocked(dbapi.loadAccessTokenById).mockResolvedValue(partial<WithId<Document>>({id: 'tok'}))
    })

    const internal = (scope: string) =>
        `Internal ${jwtutil.encode({payload: {email: 'admin@example.com', jti: 'tok', scope}, secret})}`

    it('keeps a read token to GET requests', async() => {
        vi.mocked(dbapi.loadUser).mockResolvedValue(partial<WithId<UserDocument>>({email: 'admin@example.com', privilege: 'user'}))
        await expect(accessTokenAuth({
            headers: {internal: internal('read')}, options: {secret}, method: 'POST', path: '/api/v1/user/accessTokens',
            operationDoc: {tags: ['user']}
        })).rejects.toMatchObject({status: 403})
        await expect(accessTokenAuth({
            headers: {internal: internal('read')}, options: {secret}, method: 'GET', path: '/api/v1/user/fullAccessTokens',
            operationDoc: {tags: ['user']}
        })).rejects.toMatchObject({status: 403})
    })

    it('does not let a devices token act as an admin', async() => {
        vi.mocked(dbapi.loadUser).mockResolvedValue(partial<WithId<UserDocument>>({email: 'admin@example.com', privilege: 'admin'}))
        const req: any = {headers: {internal: internal('devices')}, options: {secret}, method: 'POST', path: '/s/upload/image'}
        await expect(accessTokenAuth(req)).resolves.toBe(true)
        expect(req.user.privilege).toBe('user')
    })
})
