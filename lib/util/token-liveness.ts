import url from 'node:url'
import * as jwtutil from './jwtutil.js'
import logger from './logger.js'

/*
 * Whether an access token is still valid, for the device units, which have no database.
 * Deleting an access token revokes it, but a device only checks the signature: a revoked token
 * would still open the screen of a device its owner holds. Tokens with a jti (access tokens) are
 * asked about at the storage unit, which checks them like the API; login tokens have no jti and
 * expire within a day. A storage unit that cannot be reached does not block screens: the answer
 * is then yes, with a warning.
 */
const CACHE_MS = 60_000

export const createTokenLiveness = (storageUrl: string, fetchImpl: typeof fetch = fetch) => {
    const log = logger.createLogger('token-liveness')
    const cache = new Map<string, {live: boolean; at: number}>()
    return async(token: string, secret: string): Promise<boolean> => {
        const jti = jwtutil.decode(token, secret)?.jti
        if (!jti) {
            return true
        }
        const cached = cache.get(jti)
        if (cached && Date.now() - cached.at < CACHE_MS) {
            return cached.live
        }
        let live = true
        try {
            const res = await fetchImpl(url.resolve(storageUrl, 's/token'), {
                headers: {Authorization: `Bearer ${token}`},
                redirect: 'manual'
            })
            if ([401, 403, 303].includes(res.status)) {
                live = false
            }
            else if (res.status !== 204) {
                log.warn('Could not check a token at the storage unit: HTTP %s', res.status)
            }
        }
        catch (err: unknown) {
            log.warn('Could not check a token at the storage unit: %s', err instanceof Error ? err.message : String(err))
        }
        cache.set(jti, {live, at: Date.now()})
        return live
    }
}
