import {errorMessage as formatCaughtError} from '../../../util/validation.js'

import { WithId } from 'mongodb'
import dbapi from '../../../db/api.js'
import { UserDocument } from '../../../db/documents.ts'
import { createAccessTokenCheck } from '../../../util/access-token-check.js'
import * as apiutil from '../../../util/apiutil.js'
import * as jwtutil from '../../../util/jwtutil.js'
import logger from '../../../util/logger.js'
import {isOperationAllowed, scopeOf, userForScope, type TokenScope} from '../../../util/token-scope.js'

const log = logger.createLogger('api:helpers:securityHandlers')
let upsertQueue: Promise<unknown> | undefined

// Every API request is authenticated twice: by the app-wide middleware, before the operation
// is known, and per operation, for its scope. The second pass reuses what the first one loaded
// for the same token instead of reading the token and the user from Mongo again.
interface ResolvedCredentials {
    tokenId: string
    data: NonNullable<ReturnType<typeof jwtutil.decode>>
    internalJwt: string
    user: WithId<UserDocument> | null
}
const resolvedCredentials = new WeakMap<object, ResolvedCredentials>()

const accessTokenExists = createAccessTokenCheck(id => dbapi.loadAccessTokenById(id).then(Boolean))

// Specifications: https://tools.ietf.org/html/rfc6750#section-2.1
// checkScope: false only checks the credentials. The app-wide auth middleware runs before the
// operation is known, so it would judge every request as untagged and refuse a devices token
// on the device endpoints; the per-operation pass checks the scope.
async function accessTokenAuth(req: { headers?: import('http').IncomingHttpHeaders; method?: string; options?: {secret: string}; path?: string; operationDoc?: {tags?: string[]}; user?: unknown; internalJwt?: string; ip?: string }, {checkScope = true}: {checkScope?: boolean} = {}) {
    if (!req.options) {
        throw new Error('Authentication options are missing')
    }
    const operationTag = req.operationDoc?.tags ?? ['not-swagger']

    const isNotAllowed = (user: WithId<UserDocument>|null) => !user || (
        user.privilege === apiutil.USER && operationTag.indexOf('admin') > -1
    )
    const forbidden = {
        status: 403,
        message: 'Forbidden: privileged operation (admin)'
    }
    const assertScope = (scope: TokenScope) => {
        const operation = {
            method: req.method ?? 'GET',
            path: String(req.path ?? '').replace(/^\/api\/v1(?=\/|$)/i, ''),
            tags: Array.isArray(operationTag) ? operationTag : []
        }
        if (checkScope && !isOperationAllowed(scope, operation)) {
            throw {
                status: 403,
                message: `Forbidden: the token scope "${scope}" does not allow this operation`
            }
        }
    }

    if (typeof req.headers?.authorization === 'string') {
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

        const resolved = resolvedCredentials.get(req)
        if (resolved && resolved.tokenId === tokenId) {
            const scope = scopeOf(resolved.data)
            if (checkScope && !isOperationAllowed(scope, {
                method: req.method ?? 'GET',
                path: String(req.path ?? '').replace(/^\/api\/v1/, ''),
                tags: Array.isArray(operationTag) ? operationTag : []
            })) {
                throw {
                    status: 403,
                    message: `Forbidden: the token scope "${scope}" does not allow this operation`
                }
            }
            if (resolved.user) {
                if (isNotAllowed(resolved.user)) {
                    throw forbidden
                }
                req.user = userForScope(resolved.user, scope)
                req.internalJwt = resolved.internalJwt
                return true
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
        assertScope(scope)

        await upsertQueue
        const email = data.email
        const user = await dbapi.loadUser(email)

        if (user) {
            resolvedCredentials.set(req, {tokenId, data, internalJwt, user})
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
            // The queue itself never rejects: one failed upsert used to be awaited by every later
            // request, so a single Mongo error locked everybody out until a restart
            const upsert = (upsertQueue || Promise.resolve()).then(() => dbapi.saveUserAfterLogin({
                name: data.name ?? email,
                email,
                ip: req.ip,
                ...(data.privilege && {privilege: data.privilege})
            })).catch((err: unknown) => {
                if (formatCaughtError(err) && !formatCaughtError(err)?.includes('duplicate')) {
                    throw err
                }
            })
            upsertQueue = upsert.catch(() => undefined)

            await upsert

            const user = await dbapi.loadUser(data.email)
            if (isNotAllowed(user)) {
                throw forbidden
            }

            req.user = userForScope(user!, scope)
            req.internalJwt = internalJwt
            return true
        }
    }

    else if (typeof req.headers?.internal === 'string') {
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
        // The internal header carries the same user tokens as Authorization, so the
        // token scope holds here too: a read token must not gain full rights this way
        const scope = scopeOf(data)
        assertScope(scope)
        let user
        try {
            user = await dbapi.loadUser(data.email)
        }
        catch (err: unknown) {
            log.error('Could not load user: %s', formatCaughtError(err))
            throw {
                status: 401,
                message: 'Could not load user'
            }
        }
        if (!user) {
            throw {
                status: 401,
                message: 'User is not exist'
            }
        }
        if (isNotAllowed(user)) {
            throw forbidden
        }
        req.user = userForScope(user, scope)
        return true
    }

    else {
        throw {
            status: 401,
            message: 'Requires Authentication'
        }
    }
}
export { accessTokenAuth }
export default {
    accessTokenAuth: accessTokenAuth
}
