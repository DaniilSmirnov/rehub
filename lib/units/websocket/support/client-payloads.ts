import {isRecord} from '../../../util/validation.js'
import {isTokenScope, type TokenScope} from '../../../util/token-scope.js'

function record(input: unknown): Record<string, unknown> {
    if (!isRecord(input)) {throw new TypeError('Expected an object')}
    return input
}
function string(value: unknown): string {
    if (typeof value !== 'string') {throw new TypeError('Expected a string')}
    return value
}

export const clientPayloads = {
    note(input: unknown) {
        const value = record(input)
        return {serial: string(value.serial), note: string(value.note)}
    },
    settings: record,
    generateToken(input: unknown) {
        const value = record(input)
        const lifetime = value.lifetime ?? 0
        if (typeof lifetime !== 'number' || !Number.isFinite(lifetime) || lifetime < 0) {
            throw new TypeError('Invalid token lifetime')
        }
        const scope = value.scope ?? 'full'
        if (!isTokenScope(scope)) {
            throw new TypeError('Invalid token scope')
        }
        return {title: string(value.title), lifetime, scope: scope satisfies TokenScope}
    },
    removeToken(input: unknown) {
        const value = record(input)
        return {title: string(value.title), email: value.email === undefined ? undefined : string(value.email)}
    },
    addKey(input: unknown) {
        const value = record(input)
        return {title: string(value.title), key: string(value.key)}
    },
    acceptKey(input: unknown) {
        const value = record(input)
        return {title: string(value.title), fingerprint: string(value.fingerprint)}
    },
    removeKey(input: unknown) {
        return {fingerprint: string(record(input).fingerprint)}
    },
    command(input: unknown) {
        return {command: string(record(input).command)}
    }
}
