import {errorDetails} from '../../../util/validation.js'
import {errorMessage as formatCaughtError, errorStack as caughtErrorStack} from '../../../util/validation.js'
import * as Sentry from '@sentry/node'
import { Response } from 'express'
import _ from 'lodash'
import dbapi from '../../../db/api.js'
import * as apiutil from '../../../util/apiutil.js'
import logger from '../../../util/logger.js'
import { InstallMessage } from '../../../wire/wire.js'
import { useDevice,UseDeviceError } from '../helpers/useDevice.js'
import type { ApiRequest } from '../types.js'
import { deriveRequest } from '../types.js'
import groups from './groups.js'
import {AutotestQueue} from '../helpers/autotest-queue.js'

const log = logger.createLogger('api:controllers:autotests')

/** The longest a run may wait for devices, in seconds. */
export const MAX_WAIT_SECONDS = 3600

export const autotestQueue = new AutotestQueue((groups, filters) => dbapi.countBookableDevicesWithFilters(groups, filters))

const deviceFilters = (query: ApiRequest['query']): Record<string, unknown> =>
    _.pickBy({abi: query.abi, model: query.model, version: query.version, sdk: query.sdk, type: query.type},
        (value) => value !== undefined && value !== null && value !== '')

const isTrue = (value: unknown) => value === true || value === 'true'

async function captureDevices(req: ApiRequest, res: Response) {
    const wait = Number(req.query.wait ?? 0)
    if (!Number.isFinite(wait) || wait < 0 || wait > MAX_WAIT_SECONDS) {
        return apiutil.respond(res, 400, `Bad Request: wait must be from 0 to ${MAX_WAIT_SECONDS} seconds`)
    }
    if (wait > 0) {
        const aborted = new AbortController()
        const onClose = () => aborted.abort()
        req.once?.('close', onClose)
        const result = await autotestQueue.wait({
            email: req.user.email,
            run: req.query.run,
            amount: Number(req.query.amount),
            needAmount: isTrue(req.query.need_amount),
            groups: req.user.groups.subscribed,
            filters: deviceFilters(req.query),
        }, wait * 1000, aborted.signal)
        req.off?.('close', onClose)
        if (result === 'cancelled') {
            return
        }
        if (result === 'timeout') {
            return apiutil.respond(res, 409, `Cant create group. Not enough free devices (waited ${wait} s)`)
        }
    }
    return capture(req, res)
}

function capture(req: ApiRequest, res: Response) {
    const amount = Number(req.query.amount)
    const needAmount = isTrue(req.query.need_amount)
    const runId = req.query.run // instead of group name
    const runUrl = typeof req.query.runUrl === 'string' ? req.query.runUrl : undefined
    const abi = req.query.abi
    const model = req.query.model
    const type = req.query.type
    const sdk = req.query.sdk
    const version = req.query.version
    const email = req.user.email
    const privilege = req.user.privilege
    const username = req.user.name
    const timeout = Number(req.query.timeout) * 1000 // because Date use milliseconds
    const now = Date.now()
    const start = new Date(now)
    const stop = new Date(now + timeout)
    const dates = apiutil.computeGroupDates({start: start, stop: stop}, apiutil.ONCE, 0)
    const state = apiutil.READY
    if (amount > 2 && privilege === apiutil.USER) {
        apiutil.respond(res, 400, 'Non admins cant use more than 2 devices')
        return
    }
    log.info('Creating group for autotests with params')
    log.info('Devices amount - %s', amount)
    log.info('Need amount - %s', needAmount)
    log.info('Run Id - %s', runId)
    log.info('Timeout - %s', timeout)
    groups.createGroupFunc(res, apiutil.ONCE, email, 0, runId ?? 'Autotests', username, privilege, false, dates, start, stop, 0, state, runUrl)
        .then(function(group) {
            if (typeof group !== 'boolean' && group) {
                const deviceReq: ApiRequest = Object.assign(Object.create(req), {
                    params: {
                        id: group.id
                    },
                    query: {},
                    body: {
                        amount: amount,
                        needAmount: needAmount,
                        isInternal: true,
                        abi: abi,
                        model: model,
                        version: version,
                        sdk: sdk,
                        type: type
                    },
                    user: req.user,
                })
                return dbapi.addAdminsToGroup(group.id).then(() => {
                    return groups.addGroupDevices(deviceReq, res)
                })
            }
            else {
                apiutil.respond(res, 403, 'Forbidden (groups number quota is reached, autotests)')
            }
        })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to create group: ', err.stack)
        })
}

function addDevices(req: ApiRequest, res: Response) {
    const amount = Number(req.query.amount)
    const needAmount = isTrue(req.query.need_amount)
    const abi = req.query.abi
    const model = req.query.model
    const type = req.query.type
    const sdk = req.query.sdk
    const version = req.query.version
    const groupId = req.params.id

    const deviceReq: ApiRequest = Object.assign(Object.create(req), {
        params: {
            id: groupId
        },
        query: {},
        body: {
            amount: amount,
            needAmount: needAmount,
            isInternal: true,
            abi: abi,
            model: model,
            version: version,
            sdk: sdk,
            type: type
        },
        user: req.user,
    })
    return groups.addGroupDevices(deviceReq, res)
}

function freeDevices(req: ApiRequest, res: Response) {
    // Devices go back to the pool: let a waiting run look now rather than at the next tick
    setTimeout(() => autotestQueue.poke(), 1000).unref?.()
    const groupId = req.query.group
    let request = deriveRequest(req, {
        body: {
            ids: groupId
        },
        user: req.user,
        query: {
            redirected: true
        },
        options: req.options
    })
    return groups.deleteGroups(request, res)
}

function installOnDevice(req: ApiRequest, res: Response) {
    const serial = req.params.serial
    const apkUrl = req.body.url.replace('apk', 'blob')
    const rawInstallFlags = apiutil.getBodyParameter(req.body, 'installFlags')
    let installFlags: string[] | undefined
    if (rawInstallFlags) {
        installFlags = _.without(rawInstallFlags.toString().split(','), '')
    }
    log.info(`Install apk from url: ${apkUrl}`)
    log.info('Adb install flags: ' + installFlags)
    // log.info('Manifest captured succesfully')
    let manifest = {
        package: 'app_from_api',
        application: {launcherActivities: []}
    }
    return dbapi.loadDeviceBySerial(serial).then(async device => {
        if (device === null) {
            res.status(404).json({
                success: false,
                description: 'Could not find device by serial'
            })
            return
        }
        log.info('Sending InstallMessage to %s/%s', device.provider.name, device.serial)
        try {
            const result = await req.options.txmanager.runTransaction(
                device.provider.name,
                device.serial,
                InstallMessage,
                {
                    href: apkUrl,
                    launch: false, // <- doesn't work
                    isApi: true,
                    manifest: JSON.stringify(manifest),
                    installFlags: installFlags || [],
                    jwt: req.internalJwt
                },
                {timeout: apiutil.INSTALL_APK_WAIT}
            )
            log.info('Installation result: ' + result.data)
            return res.json({
                success: true,
                description: result.data
            })
        }
        catch (err: unknown) {
            log.info('Installation failed: ' + (errorDetails(err).data ?? formatCaughtError(err) ?? err))
            return res.status(400).json({
                success: false,
                description: errorDetails(err).data ?? 'Installation failed'
            })
        }
    })
}

async function useAndConnectDevice(req: ApiRequest, res: Response) {
    const serial = req.hasOwnProperty('body') ? req.body.serial : req.query.serial
    try {
        const device = await dbapi.loadDevice(req.user.groups.subscribed, serial)
        if (!device) {
            return apiutil.respond(res, 404, 'Device not found')
        }
        const remoteConnectUrl = await useDevice({
            user: req.user,
            device,
            usage: 'automation',
            log,
            runTransaction: (mt, m, opts) =>
                req.options.txmanager.runTransaction(device.provider.name, device.serial, mt, m, opts),
        })

        return res.json({
            success: true,
            description: 'Device is in use and remote connection is enabled',
            remoteConnectUrl
        })
    }
    catch (err: unknown) {
        switch (err) {
        case UseDeviceError.NOT_FOUND:
            return res.status(404).json({
                success: false,
                description: 'Device not found'
            })

        case UseDeviceError.ALREADY_IN_USE:
            return res.status(403).json({
                success: false,
                description: 'Device is currently in use or not available'
            })

        case UseDeviceError.FAILED_JOIN:
            Sentry.captureMessage('504: Device is not responding (failed to join group)')
            return apiutil.respond(res, 504, 'Device is not responding (failed to join group)')

        case UseDeviceError.FAILED_CONNECT:
            Sentry.captureMessage('504: Device is not responding (failed to connect to device)')
            return apiutil.respond(res, 504, 'Device is not responding (failed to connect to device)')

        default:
            log.error('Failed to load device "%s": ', req.params.serial, caughtErrorStack(err))
            apiutil.respond(res, 500, 'Failed to load device', {deviceSerial: req.params.serial})
        }
    }
}
function getAutotestQueue(req: ApiRequest, res: Response) {
    const isAdmin = req.user.privilege === apiutil.ADMIN
    const queue = autotestQueue.list().map((entry) => isAdmin || entry.email === req.user.email
        ? entry
        : {...entry, email: undefined, run: undefined})
    return apiutil.respond(res, 200, 'Autotest queue', {queue})
}

export { addDevices,captureDevices,freeDevices,getAutotestQueue,installOnDevice,useAndConnectDevice }
export default {
    getAutotestQueue,
    captureDevices: captureDevices,
    freeDevices: freeDevices,
    installOnDevice: installOnDevice,
    useAndConnectDevice: useAndConnectDevice,
    addDevices: addDevices
}
