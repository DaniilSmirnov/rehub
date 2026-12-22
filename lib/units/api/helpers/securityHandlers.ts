
import dbapi from '../../../db/api.js'
import * as jwtutil from '../../../util/jwtutil.js'
import logger from '../../../util/logger.js'
import * as apiutil from '../../../util/apiutil.js'
import {createAccessTokenCheck} from '../../../util/access-token-check.js'
import {isOperationAllowed, scopeOf, userForScope} from '../../../util/token-scope.js'

const log = logger.createLogger('api:helpers:securityHandlers')
let upsertQueue: Promise<unknown> | undefined

const accessTokenExists = createAccessTokenCheck(id => dbapi.loadAccessTokenById(id).then(Boolean))

// Specifications: https://tools.ietf.org/html/rfc6750#section-2.1
async function accessTokenAuth(req: any) {
    let operationTag: string[] | string
    if (req.operationDoc) {
        operationTag = req.operationDoc.tags
    }
    else {
        operationTag = 'not-swagger'
    }


    const isNotAllowed = (user: any) => !user || (
        user.privilege === apiutil.USER && operationTag.indexOf('admin') > -1
    )
    const forbidden = {
        status: 403,
        message: 'Forbidden: privileged operation (admin)'
    }

    if (req.headers.authorization) {
        const authHeader = req.headers.authorization.split(' ')
        const format = authHeader[0]
        const tokenId = authHeader[1]
        if (format !== 'Bearer') {
            log.error('Invalid Header Format')
            throw {
                status: 401,
                message: 'Authorization header should be in "Bearer $AUTH_TOKEN" format'
            }
        }
        if (!tokenId) {
            log.error('Bad Access Token Header or missed cookie')
            throw {
                status: 401,
                message: 'No Credentials'
            }
        }

        let data
        let loaded = false
        let internalJwt = tokenId
        try {
            data = jwtutil.decode(tokenId, req.options.secret)
        }
        catch {
            data = null
        }
        if (!data) {
            const token = await dbapi.loadAccessTokenById(tokenId)
            if (!token) {
                throw {
                    status: 401,
                    message: 'Unknown token'
                }
            }
            data = jwtutil.decode(token.jwt, req.options.secret)
            internalJwt = token.jwt
            loaded = true
        }

        if (!data?.email || data.watch !== undefined) {
            throw {
                status: 401,
                message: 'Bad token'
            }
        }

        if (data.jti && !loaded && !await accessTokenExists(data.jti)) {
            throw {
                status: 401,
                message: 'Revoked token'
            }
        }

        const scope = scopeOf(data)
        const operation = {
            method: req.method,
            path: String(req.path ?? '').replace(/^\/api\/v1/, ''),
            tags: Array.isArray(operationTag) ? operationTag : []
        }
        if (!isOperationAllowed(scope, operation)) {
            throw {
                status: 403,
                message: `Forbidden: the token scope "${scope}" does not allow this operation`
            }
        }

        await upsertQueue
        const user = await dbapi.loadUser(data.email)

        if (user) {
            if (isNotAllowed(user)) {
                throw forbidden
            }
            req.user = userForScope(user!, scope)
            req.internalJwt = internalJwt
            return true
        }
        else {
            // Solve the problem with asynchronous requests (db duplicate key)
            // when we get many requests that require upsert (updateOne -> not modified -> insert)
            upsertQueue = (upsertQueue || Promise.resolve()).then(() => dbapi.saveUserAfterLogin({
                name: data.name,
                email: data.email,
                ip: req.ip,
                ...(data.privilege && {privilege: data.privilege})
            })).catch((err: any) => {
                if (err?.message && !err?.message?.includes('duplicate')) {
                    throw err
                }
            })

            await upsertQueue

            const user = await dbapi.loadUser(data.email)
            if (isNotAllowed(user)) {
                throw forbidden
            }

            req.user = userForScope(user!, scope)
            req.internalJwt = internalJwt
            return true
        }
    }

    else if (req.headers.internal) {
        let authHeader = req.headers.internal.split(' ')
        let format = authHeader[0]
        let tokenId = authHeader[1]
        if (format !== 'Internal') {
            throw {
                status: 401,
                message: 'Authorization header should be in "Internal $AUTH_TOKEN" format'
            }
        }
        if (!tokenId) {
            log.error('Bad Access Token Header')
            throw {
                status: 401,
                message: 'Bad Credentials'
            }
        }
        let data = jwtutil.decode(tokenId, req.options.secret)
        if (!data?.email || data.watch !== undefined) {
            throw {
                status: 401,
                message: 'Bad JWT'
            }
        }
        if (data.jti && !await accessTokenExists(data.jti)) {
            throw {status: 401, message: 'Revoked token'}
        }
        try {
            const user = await dbapi.loadUser(data.email)
            if (user) {
                if (isNotAllowed(user)) {
                    throw forbidden
                }
                req.user = user
                return true
            }
            else {
                throw {
                    status: 401,
                    message: 'User is not exist'
                }
            }
        }
        catch (err: any) {
            log.error('Could not load user: %s', err?.message)
            throw {
                status: 401,
                message: 'Could not load user'
            }
        }
    }

    else {
        throw {
            status: 401,
            message: 'Requires Authentication'
        }
    }
}
export {accessTokenAuth}
export default {
    accessTokenAuth: accessTokenAuth
}
