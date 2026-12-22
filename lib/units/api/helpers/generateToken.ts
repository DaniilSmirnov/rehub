import {v4 as uuidv4} from 'uuid'
import * as jwtutil from '../../../util/jwtutil.js'
import {ONE_MONTH} from '../../../util/apiutil.js'
import {isTokenScope, type TokenScope} from '../../../util/token-scope.js'

/* Access token lifetimes in months; 0 never expires */
export const ACCESS_TOKEN_LIFETIMES = [0, 1, 2, 3]

export interface GeneratedToken {
    id: string
    jwt: string
    expiresAt: number | null
    scope: TokenScope
}

const generateToken = (
    user: {email: string, name: string},
    secret: string,
    lifetime = 0,
    scope: TokenScope = 'full'
): GeneratedToken => {
    if (!ACCESS_TOKEN_LIFETIMES.includes(lifetime)) {
        throw new Error(`Invalid access token lifetime: ${lifetime}`)
    }
    if (!isTokenScope(scope)) {
        throw new Error(`Invalid access token scope: ${scope}`)
    }

    const id = `${uuidv4()}${uuidv4()}`.replace(/-/g, '')
    const expiresAt = lifetime ? Date.now() + lifetime * ONE_MONTH : null
    const jwt = jwtutil.encode({
        payload: {
            email: user.email,
            name: user.name,
            // Lets the token be revoked by deleting it
            jti: id,
            // Older tokens carry no scope and keep full rights
            ...(scope !== 'full' && {scope})
        },
        secret: secret,
        exp: expiresAt
    })
    return {id, jwt, expiresAt, scope}
}

export default generateToken
