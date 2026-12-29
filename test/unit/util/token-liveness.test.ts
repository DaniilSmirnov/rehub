import {describe, expect, it, vi} from 'vitest'
import * as jwtutil from '../../../lib/util/jwtutil.js'
import {createTokenLiveness} from '../../../lib/util/token-liveness.js'

const secret = 'secret'
const accessToken = jwtutil.encode({payload: {email: 'a@x', jti: 'tok-1'}, secret})
const loginToken = jwtutil.encode({payload: {email: 'a@x'}, secret})
const answer = (status: number) => vi.fn(async (_url: string, _init?: RequestInit) => ({status}) as Response)

describe('token liveness', () => {
    it('asks the storage unit about access tokens', async() => {
        const fetchImpl = answer(204)
        expect(await createTokenLiveness('http://storage/', fetchImpl as any)(accessToken, secret)).toBe(true)
        expect(fetchImpl).toHaveBeenCalledWith('http://storage/s/token', expect.objectContaining({
            headers: {Authorization: `Bearer ${accessToken}`}, redirect: 'manual'
        }))
    })

    it.each([401, 403, 303])('treats HTTP %s as revoked', async status => {
        expect(await createTokenLiveness('http://storage/', answer(status) as any)(accessToken, secret)).toBe(false)
    })

    it('does not ask about login tokens, which have no jti', async() => {
        const fetchImpl = answer(401)
        expect(await createTokenLiveness('http://storage/', fetchImpl as any)(loginToken, secret)).toBe(true)
        expect(fetchImpl).not.toHaveBeenCalled()
    })

    it('does not block screens when the storage unit is down, and caches answers', async() => {
        const fetchImpl = vi.fn(async () => {throw new Error('ECONNREFUSED')})
        const live = createTokenLiveness('http://storage/', fetchImpl as any)
        expect(await live(accessToken, secret)).toBe(true)
        expect(await live(accessToken, secret)).toBe(true)
        expect(fetchImpl).toHaveBeenCalledTimes(1)
    })
})
