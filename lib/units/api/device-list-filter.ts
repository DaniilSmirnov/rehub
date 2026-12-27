import type { Filter } from 'mongodb'
import type { DeviceDocument } from '../../db/documents.js'
import type { ApiRequest } from './types.js'

/** The owner filter value for devices nobody uses. */
export const OWNER_NONE = 'none'
/** The owner filter value for the devices of the caller. */
export const OWNER_ME = 'me'

const invalid = (name: string) => Object.assign(new Error(`Invalid ${name}`), {status: 400})

// express-openapi coerces a query parameter that the spec types as a boolean;
// a direct call of the controller may still pass the string
function optionalBoolean(value: string | boolean | undefined, name: string): boolean | undefined {
    if (value === undefined) {return undefined}
    if (typeof value === 'boolean') {return value}
    if (value === 'true') {return true}
    if (value === 'false') {return false}
    throw invalid(name)
}

function optionalList(value: string | boolean | undefined, name: string): string[] | undefined {
    if (value === undefined) {return undefined}
    if (typeof value !== 'string') {throw invalid(name)}
    const items = value.split(',').map(item => item.trim()).filter(Boolean)
    if (!items.length) {throw invalid(name)}
    return items
}

function optionalString(value: string | boolean | undefined, name: string): string | undefined {
    if (value === undefined) {return undefined}
    if (typeof value !== 'string' || !value.trim()) {throw invalid(name)}
    return value.trim()
}

/**
 * The MongoDB filter of the GET /devices query parameters, ANDed with the target of the request.
 * Returns null when the request names no filter. Throws an error with status 400 on a bad value.
 */
export function deviceListFilter(req: Pick<ApiRequest, 'query' | 'user'>): Filter<DeviceDocument> | null {
    const conditions: Filter<DeviceDocument>[] = []

    const serials = optionalList(req.query.serial, 'serial')
    if (serials) {
        conditions.push(serials.length === 1 ? {serial: serials[0]} : {serial: {$in: serials}})
    }

    const present = optionalBoolean(req.query.present, 'present')
    if (present !== undefined) {
        // A device that never reported presence is not present
        conditions.push(present ? {present: true} : {present: {$ne: true}})
    }

    const ready = optionalBoolean(req.query.ready, 'ready')
    if (ready !== undefined) {
        conditions.push(ready ? {ready: true} : {ready: {$ne: true}})
    }

    // The list shows no owner for a disconnected device (datautil.normalize): the filter agrees
    const owner = optionalString(req.query.owner, 'owner')
    if (owner === OWNER_NONE) {
        // Also matches devices that have never had an owner
        conditions.push({$or: [{owner: null}, {present: {$ne: true}}]})
    }
    else if (owner !== undefined) {
        conditions.push({'owner.email': owner === OWNER_ME ? req.user.email : owner, present: true})
    }

    // A device belongs to a group by its current group or by its origin group
    const group = optionalString(req.query.group, 'group')
    if (group !== undefined) {
        conditions.push({$or: [{'group.id': group}, {'group.origin': group}]})
    }

    if (!conditions.length) {return null}
    return conditions.length === 1 ? conditions[0] : {$and: conditions}
}
