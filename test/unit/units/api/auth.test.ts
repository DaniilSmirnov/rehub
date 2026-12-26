import {beforeEach, describe, expect, it, vi} from 'vitest'
vi.mock('../../../../lib/units/api/helpers/securityHandlers.js', () => ({accessTokenAuth: vi.fn()}))
import {accessTokenAuth} from '../../../../lib/units/api/helpers/securityHandlers.js'
import {auth} from '../../../../lib/units/api/auth.js'
import type {Request} from 'express'
import {apiResponse} from '../../support/api.js'
import {partial, type DeepPartial} from '../../support/partial.js'

type AuthRequest = Request & {options?: {secret: string}}
const authRequest = (req: DeepPartial<AuthRequest>) => partial<AuthRequest>(req)
const response = () => {const res = {status: vi.fn(), json: vi.fn()}; res.status.mockReturnValue(res); return apiResponse(res)}
beforeEach(() => vi.clearAllMocks())
describe('REST auth middleware', () => {
    it('returns a JSON 401 instead of redirecting an unauthenticated API client', () => {
        const res = response(), next = vi.fn()
        auth({secret: 'secret'})(authRequest({headers: {}}), res, next)
        expect(res.status).toHaveBeenCalledWith(401)
        expect(res.json).toHaveBeenCalledWith({message: 'Requires Authentication'})
        expect(next).not.toHaveBeenCalled()
    })
    it('passes authenticated requests on with the signing secret', async () => {
        vi.mocked(accessTokenAuth).mockResolvedValue(true)
        const req = authRequest({headers: {authorization: 'Bearer token'}}), next = vi.fn()
        auth({secret: 'secret'})(req, response(), next)
        await vi.waitFor(() => expect(next).toHaveBeenCalledWith())
        expect(req.options?.secret).toBe('secret')
        // Before routing the operation is unknown: the scope is checked per operation
        expect(accessTokenAuth).toHaveBeenCalledWith(req, {checkScope: false})
    })
    it('returns 500 for an unexpected authentication backend failure', async () => {
        vi.mocked(accessTokenAuth).mockRejectedValue(new Error('Database unavailable'))
        const res = response(), next = vi.fn()
        auth({secret: 'secret'})(authRequest({headers: {authorization: 'Bearer token'}}), res, next)
        await vi.waitFor(() => expect(res.status).toHaveBeenCalledWith(500))
        expect(next).not.toHaveBeenCalled()
    })
})
