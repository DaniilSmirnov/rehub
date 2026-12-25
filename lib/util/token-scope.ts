/*
 * What an access token may do.
 *
 *   full     everything its owner may do (tokens made before scopes existed)
 *   devices  use devices: device lists, booking and releasing them, the
 *            autotests API and the device WebSocket; nothing tagged admin
 *   read     GET requests only; no WebSocket
 *
 * No scope may read or manage access tokens except full, so a narrow token
 * cannot be traded for a wider one.
 */
export const TOKEN_SCOPES = ['full', 'devices', 'read'] as const
export type TokenScope = typeof TOKEN_SCOPES[number]

export const isTokenScope = (value: unknown): value is TokenScope =>
    typeof value === 'string' && (TOKEN_SCOPES as readonly string[]).includes(value)

// A token without a scope claim predates scopes and keeps full rights
export const scopeOf = (payload: {scope?: unknown} | null | undefined): TokenScope =>
    isTokenScope(payload?.scope) ? payload.scope : 'full'

export interface ScopedOperation {
    method: string
    // Path under the API base, e.g. /user/devices/abc
    path: string
    tags: string[]
}

const TOKEN_PATHS = /\/(accessTokens|fullAccessTokens)(\/|$)/
const DEVICE_TAGS = new Set(['devices', 'autotests'])
// Device endpoints of the current user (tagged "user")
const USER_DEVICE_PATHS = /^\/(user\/?$|user\/devices(\/|$)|devices\/[^/]+\/(size|owner|type)$)/

export const isOperationAllowed = (scope: TokenScope, operation: ScopedOperation): boolean => {
    if (scope === 'full') {
        return true
    }
    if (TOKEN_PATHS.test(operation.path)) {
        return false
    }
    if (scope === 'read') {
        return ['GET', 'HEAD'].includes(operation.method.toUpperCase())
    }
    // devices
    if (operation.tags.includes('admin')) {
        return false
    }
    return operation.tags.some(tag => DEVICE_TAGS.has(tag)) || USER_DEVICE_PATHS.test(operation.path)
}

export const allowsWebSocket = (scope: TokenScope): boolean => scope !== 'read'

// The user as a token of this scope acts: a devices token never acts as an
// admin, even when its owner is one.
export const userForScope = <T extends {privilege?: string}>(user: T, scope: TokenScope): T =>
    scope === 'devices' && user.privilege === 'admin' ? {...user, privilege: 'user'} : user
