import {isRecord, isStringArray} from './validation.js'
import * as Sentry from '@sentry/node'
import Promise from 'bluebird'
import { Response } from 'express'
import _ from 'lodash'
import type { Document,WithId } from 'mongodb'
import type { DeviceDocument,GroupDocument } from '../db/documents.js'
import type { MutationResult } from '../db/mutation-result.js'
import type { ApiRequest } from '../units/api/types.js'
import { ConnectGetForwardUrlMessage } from '../wire/wire.js'
import datautil from './datautil.js'
import logger from './logger.js'
const log = logger.createLogger('api:controllers:apiutil')
export const PENDING = 'pending'
export const READY = 'ready'
export const WAITING = 'waiting'
export const NOT_FOUND = 'not found'
export const BOOKABLE = 'bookable'
export const STANDARD = 'standard'
export const ONCE = 'once'
export const DEBUG = 'debug'
export const ORIGIN = 'origin'
export const STANDARDIZABLE = 'standardizable'
export const ROOT = 'root'
export const ADMIN = 'admin'
export const USER = 'user'
export const STF_ADMIN_EMAIL = process.env.STF_ADMIN_EMAIL || 'administrator@fakedomain.com'
export const ONE_SECOND = 1000
export const ONE_MN = ONE_SECOND * 60
export const FIVE_MN = 300 * 1000
export const TEN_MINUTES = FIVE_MN * 2
export const QUARTER_MINUTES = FIVE_MN * 3
export const HALF_HOUR = 1800 * 1000
export const ONE_HOUR = 3600 * 1000
export const ONE_DAY = 24 * ONE_HOUR
export const ONE_WEEK = 7 * ONE_DAY
export const ONE_MONTH = 30 * ONE_DAY
export const ONE_QUATER = 3 * ONE_MONTH
export const ONE_HALF_YEAR = 6 * ONE_MONTH
export const ONE_YEAR = 365 * ONE_DAY
export const TEN_YEARS = ONE_YEAR * 10
export const MAX_USER_GROUPS_NUMBER = 10
export const MAX_USER_GROUPS_DURATION = 15 * ONE_DAY
export const MAX_USER_GROUPS_REPETITIONS = 10
export const CLASS_DURATION: Record<string, number> = {
    once: Infinity,
    bookable: Infinity,
    standard: Infinity,
    hourly: ONE_HOUR,
    daily: ONE_DAY,
    weekly: ONE_WEEK,
    monthly: ONE_MONTH,
    quaterly: ONE_QUATER,
    halfyearly: ONE_HALF_YEAR,
    yearly: ONE_YEAR,
    debug: FIVE_MN
}
export const GRPC_WAIT_TIMEOUT = ONE_SECOND * 20
export const INSTALL_APK_WAIT = ONE_MN * 5
export const isOriginGroup = function(_class: string|undefined) {
    return _class === BOOKABLE || _class === STANDARD
}
export const isAdminGroup = function(_class: string) {
    return isOriginGroup(_class) || _class === DEBUG
}
export const truncateString = (str: string, num: number) =>{
    if (str.length > num) {
        return str.slice(0, num) + '...'
    }
    else {
        return str
    }
}

/**
 * Respond to an api call helper function
 * @param {*} res Express js response object
 * @param {number} code Code to respond with
 * @param {string=} message Error message
 * @param {object=} data Additional data to append to an object
 * @returns {*} res
 */
export const respond = function(res: Response, code: number, message?: string, data?: Record<string, unknown>) {
    if (res.headersSent) {
        log.error('Headers already sent when trying to respond with', code, message, data)
        return res
    }
    log.info('Responding with %s %s %s', code, message, truncateString(JSON.stringify(data) + '', 600))
    Sentry.addBreadcrumb({
        data: {code, message, data},
        message: 'Responding to API call.',
        level: 'info',
        type: 'default'
    })
    const status = code >= 200 && code < 300
    const response: Record<string, unknown> = {
        success: status,
        description: message
    }
    if (data) {
        for (const key in data) {

            if (data.hasOwnProperty(key)) {
                response[key] = data[key]
            }
        }
    }
    res.setHeader('Cache-Control', 'no-store')
    res.status(code).json(response)
    return res
}
export const internalError = function(res: Response, ...args: unknown[]) {
    log.error(String(args[0] ?? 'Internal error'), ...args.slice(1))
    console.trace('error occured here')
    respond(res, 500, 'Internal Server Error')
}
export const publishGroup = <T>(group: T): T => {
    if (group && typeof group === 'object') {
        Reflect.deleteProperty(group, 'createdAt')
        Reflect.deleteProperty(group, 'ticket')
    }
    return group
}

export const publishTeam = function(team: WithId<Document>|null) {
    if (team) {Reflect.deleteProperty(team, '_id')}
    return team
}
export const publishDevice = function(device: WithId<DeviceDocument>|null, req: ApiRequest, isGenerator?: boolean) {
    if (!device) {return null}
    let user = req.user
    datautil.normalize(device, user, isGenerator)
    return device
}
export const publishUser = <T>(user: T): T => user
export const publishAccessToken = <T extends object>(token: T): T => {
    Reflect.deleteProperty(token, '_id')
    return token
}
export const filterDevice = function(req: ApiRequest, device: WithId<DeviceDocument>) {
    const fields = req.query.fields
    let isGenerator = false
    if (req.headers.is_generator === '1') {
        isGenerator = true
        const provider = device.provider?.name
        if (provider) {void req.options.txmanager.runTransaction(provider, device.serial, ConnectGetForwardUrlMessage, {}, {timeout: 5000})
            .catch(error => log.warn('Unable to request forwarding URL for %s: %s', device.serial, error))}
    }
    if (fields) {
        return _.pick(publishDevice(device, req, isGenerator), fields.split(','))
    }
    return publishDevice(device, req, isGenerator)
}
export const computeDuration = function(group: Pick<GroupDocument, 'devices' | 'dates' | 'repetitions'>, deviceNumber: number) {
    const window = group.dates[0]
    if (!window) {throw new Error('Group has no booking dates')}
    return (group.devices.length + deviceNumber) * (window.stop.getTime() - window.start.getTime()) * (group.repetitions + 1)
}

export const lightComputeStats = function(res: Response, stats: {locked?: boolean; modifiedCount?: number}) {
    if (stats.locked) {
        respond(res, 429, 'Too many requests. Destination object is locked')
        return Promise.reject('busy')
    }
    return 'not found'
}
export const computeStats = function(res: Response, stats: MutationResult<unknown>, objectName: string, ...lock: Record<string, unknown>[]) {
    if (stats.modifiedCount === 0) {
        if (stats.skipped) {
            return respond(res, 404, `Not Found (${objectName})`)
        }
        if (stats.locked) {
            return respond(res, 429, 'Too many requests. Destination object is locked')
        }
        console.trace(`403 from here Forbidden (${objectName} not changed)`)
        return respond(res, 403, `Forbidden (${objectName} not changed)`)
    }
    if (lock.length) {
        lock[0][objectName] = stats.changes[0].new_val
    }
    return true
}
export const lockResult = <T>(stats: MutationResult<T>) => {
    const locked = !(stats.modifiedCount > 0 || stats.matchedCount > 0)
    return {status: !locked, data: {...stats, locked}}
}
export const lockDeviceResult = async<T>(stats: MutationResult<T>, fn: (groups: string[], serial: string) => PromiseLike<T[]>, groups: string[], serial: string) => {
    const result = lockResult(stats)
    if (!result.status && !(await fn(groups, serial)).length) {
        result.data.locked = false
        result.status = true
    }
    return result
}

const sleep = (delay: number|undefined) => new Promise((resolve) => {
    setTimeout(resolve, delay)
})

export interface RetryResult<T> {status: boolean; data: T}
export const setIntervalWrapper = async<T = unknown>(fn: () => RetryResult<T> | PromiseLike<RetryResult<T>>, numTimes: number, delay: number): globalThis.Promise<T> => {
    let lastResult: RetryResult<T> | undefined
    for (let attempt = 0; attempt < numTimes; attempt++) {
        log.warn(`Trying ${fn.name} ${attempt + 1}/${numTimes}`)
        lastResult = await fn()
        if (lastResult.status) {
            return lastResult.data
        }
        if (attempt + 1 < numTimes) {
            await sleep(delay)
        }
    }
    throw lastResult?.data
}

export const setIntervalWrapperOld = async function<T>(fn: () => PromiseLike<RetryResult<T>>, numTimes: number, delay: number|undefined): globalThis.Promise<T> {
    return Promise.resolve(fn()).then(function(result) {
        if (result.status) {
            return result.data
        }
        return new Promise<T>(function(resolve, reject) {
            let counter = 0
            const interval = setInterval(function() {
                return Promise.resolve(fn()).then(function(result) {
                    if (result.status || ++counter === numTimes) {
                        if (!result.status && counter === numTimes) {
                            log.warn('%s() failed %s times in a loop!', fn.name, counter)
                        }
                        clearInterval(interval)
                        resolve(result.data)
                    }
                })
                    .catch(function(err) {
                        clearInterval(interval)
                        reject(err)
                    })
            }, delay)
        })
    })
}
export const redirectApiWrapper = function(field: string, fn: import("../units/api/types.js").ApiHandler, req: ApiRequest, res: Response) {
    // what the actual fuck
    if (typeof req.body === 'undefined') {
        req.body = {}
    }
    req.body[field + 's'] = req.query[field] ?? req.params[field]
    req.query.redirected = true
    fn(req, res)
}
export const computeGroupDates = function(lifeTime: { start: Date; stop: Date }, _class: string, repetitions: number) {
    const dates = new Array(lifeTime)
    for (let repetition = 1, currentLifeTime = {
        start: new Date(lifeTime.start.getTime()),
        stop: new Date(lifeTime.stop.getTime())
    }; repetition < repetitions; repetition++) {
        currentLifeTime.start = new Date(currentLifeTime.start.getTime() +
            CLASS_DURATION[_class])
        currentLifeTime.stop = new Date(currentLifeTime.stop.getTime() +
            CLASS_DURATION[_class])
        dates.push({
            start: new Date(currentLifeTime.start.getTime()),
            stop: new Date(currentLifeTime.stop.getTime())
        })
    }
    return dates
}
export const checkBodyParameter = (body: unknown, parameter: string): boolean =>
    isRecord(body) && body[parameter] !== undefined

export function getBodyParameter(body: unknown, parameter: 'amount'): number | undefined
export function getBodyParameter(body: unknown, parameter: 'needAmount' | 'isInternal'): boolean | undefined
export function getBodyParameter(body: unknown, parameter: 'filters'): Record<string, unknown> | undefined
export function getBodyParameter(body: unknown, parameter: 'installFlags'): string | string[] | undefined
export function getBodyParameter(body: unknown, parameter: 'serials' | 'emails' | 'abi' | 'model' | 'version' | 'sdk' | 'type'): string | undefined
export function getBodyParameter(body: unknown, parameter: string): unknown {
    if (!isRecord(body) || body[parameter] === undefined) {return undefined}
    const value = body[parameter]
    const invalid = () => Object.assign(new TypeError(`Invalid body parameter: ${parameter}`), {status: 400})
    if (parameter === 'amount') {
        if (typeof value !== 'number' && typeof value !== 'string') {throw invalid()}
        const number = Number(value)
        if (!Number.isFinite(number) || number < 0) {throw invalid()}
        return number
    }
    if (parameter === 'needAmount' || parameter === 'isInternal') {
        if (typeof value === 'boolean') {return value}
        if (value === 'true' || value === 'false') {return value === 'true'}
        throw invalid()
    }
    if (parameter === 'filters') {
        if (!isRecord(value)) {throw invalid()}
        return value
    }
    if (parameter === 'installFlags' && isStringArray(value)) {return value}
    if (typeof value !== 'string') {throw invalid()}
    return value
}

// Only a parameter wrapped as {value} counts, as in develop: express gives plain strings and
// redirectApiWrapper a plain `true`, so `redirected` keeps plural answers ("Added (group users)")
// that API clients match on
export const checkQueryParameter = (parameter: unknown): parameter is {value: unknown} =>
    parameter !== null && typeof parameter === 'object' && 'value' in parameter && parameter.value !== undefined
export function getQueryParameter(parameter: unknown): unknown {
    return checkQueryParameter(parameter) ? parameter.value : undefined
}

export const prepareFieldsForMongoDb = function(fields?: string) {
    if (fields) {
        return fields.split(',').reduce(function(result, field) {
            if(field && field.trim().length > 0) {
                return {
                    ...result,
                    [field.trim()]: 1
                }
            }
            else {
                return {
                    ...result,
                }
            }
        }, {_id: 0})
    }
    return null
}

export const hasGroupEditPermission = function(group: WithId<GroupDocument>, user: { email: string; privilege?: string }, allowModerator = true) {
    return user.privilege === ADMIN ||
    group.owner.email === user.email ||
    (allowModerator && Array.isArray(group.moderators) && group.moderators.includes(user.email))
}

export const isOwnerGroup = function(group: { owner: { email: string } }, email: string) {
    return group.owner.email === email
}

export default {
    PENDING,
    READY,
    WAITING,
    NOT_FOUND,
    BOOKABLE,
    STANDARD,
    ONCE,
    DEBUG,
    ORIGIN,
    STANDARDIZABLE,
    ROOT,
    ADMIN,
    USER,
    STF_ADMIN_EMAIL,
    ONE_SECOND,
    ONE_MN,
    FIVE_MN,
    TEN_MINUTES,
    QUARTER_MINUTES,
    HALF_HOUR,
    ONE_HOUR,
    ONE_DAY,
    ONE_WEEK,
    ONE_MONTH,
    ONE_QUATER,
    ONE_HALF_YEAR,
    ONE_YEAR,
    TEN_YEARS,
    MAX_USER_GROUPS_NUMBER,
    MAX_USER_GROUPS_DURATION,
    MAX_USER_GROUPS_REPETITIONS,
    CLASS_DURATION,
    GRPC_WAIT_TIMEOUT,
    INSTALL_APK_WAIT,
    isOriginGroup,
    isAdminGroup,
    respond,
    internalError,
    publishGroup,
    publishDevice,
    publishUser,
    publishAccessToken,
    filterDevice,
    computeDuration,
    lightComputeStats,
    computeStats,
    lockResult,
    lockDeviceResult,
    setIntervalWrapper,
    redirectApiWrapper,
    computeGroupDates,
    checkBodyParameter,
    getBodyParameter,
    checkQueryParameter,
    getQueryParameter,
    prepareFieldsForMongoDb,
    hasGroupEditPermission,
    isOwnerGroup
}
