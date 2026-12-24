import {isRecord} from './validation.js'
import assert from 'assert'
import * as jws from 'jws'
import _ from 'lodash'
import { ONE_MONTH } from './apiutil.js'
export const encode = function(options: { payload: object; secret: string; header?: Partial<jws.Header> & {exp?: number | null}; exp?: number | null }) {
    assert.ok(options.payload, 'payload required')
    assert.ok(options.secret, 'secret required')
    // Expiration time in ms; null never expires
    const exp = options.exp === undefined ? Date.now() + ONE_MONTH : options.exp
    let header: jws.Header = {
        alg: 'HS256',
        ...(exp !== null && {exp})
    }
    if (options.header) {
        header = _.merge(header, options.header)
    }
    return jws.sign({
        header: header,
        payload: options.payload,
        secret: options.secret
    })
}
export const decode = function(payload: string, secret: string) {
    if (!payload) {
        return null
    }
    if (!secret) {
        throw new Error('Secret is not set')
    }
    if (!jws.verify(payload, 'HS256', secret)) {
        return null
    }
    let decoded = jws.decode(payload, {
        json: true
    })
    if (!decoded) {return null}
    const exp: unknown = decoded.header.exp
    if (exp != null && (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= Date.now())) {
        return null
    }
    const value: unknown = decoded.payload
    return isJwtPayload(value) ? value : null
}

export interface JwtPayload {
    email?: string
    name?: string
    privilege?: string
    jti?: string
    watch?: string
    // Access token scope (see util/token-scope.ts); absent on tokens made before scopes
    scope?: string
}

function isJwtPayload(value: unknown): value is JwtPayload {
    return isRecord(value) && ['email', 'name', 'privilege', 'jti', 'watch', 'scope'].every(field =>
        value[field] === undefined || typeof value[field] === 'string')
}
