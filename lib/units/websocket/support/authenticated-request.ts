import type {IncomingMessage} from 'http'
import type {UserDocument} from '../../../db/documents.js'
import {isRecord, isStringArray} from '../../../util/validation.js'
import {isTokenScope, type TokenScope} from '../../../util/token-scope.js'

interface AuthenticatedRequest extends IncomingMessage {
    user: UserDocument
    internalJwt: string
    ip?: string
    /** Set by the auth middleware for an access token; a session login is a full token. */
    tokenScope?: TokenScope
}

function isUser(value: unknown): value is UserDocument {
    return isRecord(value) && typeof value.email === 'string' && typeof value.name === 'string' &&
        typeof value.privilege === 'string' && Array.isArray(value.adbKeys) && value.adbKeys.every(key =>
            isRecord(key) && typeof key.title === 'string' && typeof key.fingerprint === 'string' &&
            (key.publicKey === undefined || typeof key.publicKey === 'string')) &&
        isRecord(value.groups) && isStringArray(value.groups.subscribed) &&
        typeof value.groups.lock === 'boolean' && isRecord(value.groups.quotas)
}

export function isAuthenticatedRequest(request: IncomingMessage): request is AuthenticatedRequest {
    return 'user' in request && isUser(request.user) &&
        'internalJwt' in request && typeof request.internalJwt === 'string' &&
        (!('ip' in request) || request.ip === undefined || typeof request.ip === 'string') &&
        (!('tokenScope' in request) || request.tokenScope === undefined || isTokenScope(request.tokenScope))
}

interface IdentityRequest extends IncomingMessage {
    user: {email: string; name: string; group?: string}
    internalJwt: string
}
export function isIdentityRequest(request: IncomingMessage): request is IdentityRequest {
    return 'user' in request && isRecord(request.user) &&
        typeof request.user.email === 'string' && typeof request.user.name === 'string' &&
        (request.user.group === undefined || typeof request.user.group === 'string') &&
        'internalJwt' in request && typeof request.internalJwt === 'string'
}
