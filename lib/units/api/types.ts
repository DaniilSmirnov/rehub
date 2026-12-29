import type { Request,Response } from 'express'
import type { UserDocument } from '../../db/documents.js'
import type { AppTransport } from '../../wire/app-transport.js'
import type { TransactionManager } from '../../wire/transmanager.js'

export interface ApiQuery {
    fields?: string
    redirected?: boolean
    amount?: string
    need_amount?: string
    abi?: string
    action?: string
    adbPort?: string
    duration?: string
    group?: string
    lifetime?: string
    model?: string
    name?: string
    number?: string
    place?: string
    repetitions?: string
    run?: string
    runUrl?: string
    sdk?: string
    secret?: string
    serial?: string
    storageId?: string
    target?: string
    timeout?: string
    title?: string
    type?: string
    version?: string
    [name: string]: string | boolean | undefined
}
// Express supplies the body; express-openapi validates it for each operation
// before dispatching to a controller. The authenticated context is shared.
export type ApiRequest = Omit<Request<Record<string, string>>, 'query' | 'user'> & {
    query: ApiQuery
    user: UserDocument
    internalJwt: string
    serial?: string
    isInternal?: boolean
    options: {secret: string; transport: AppTransport; txmanager: TransactionManager; allowFakeDevices?: boolean}
}
export type ApiHandler = (req: ApiRequest, res: Response) => unknown

/** A controller-to-controller call retaining the authenticated request context. */
export const deriveRequest = (req: ApiRequest, overrides: Partial<ApiRequest>): ApiRequest => Object.assign(Object.create(req), overrides)

export function requireString(value: unknown, name = 'parameter'): string {
    if (typeof value !== 'string' || value.length === 0) {
        throw Object.assign(new Error(`${name} must be a non-empty string`), {status: 400})
    }
    return value
}

// express-openapi has already coerced a query parameter the spec types as a number
export function optionalNonnegativeNumber(value: string | number | undefined, name: string): number | undefined {
    if (value === undefined) {return undefined}
    const parsed = Number(value)
    if ((typeof value === 'string' && !value.trim()) || !Number.isFinite(parsed) || parsed < 0) {
        throw Object.assign(new Error(`Invalid ${name}`), {status: 400})
    }
    return parsed
}
