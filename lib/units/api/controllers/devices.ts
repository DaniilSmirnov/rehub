import {errorMessage as formatCaughtError} from '../../../util/validation.js'
import {errorStack as caughtErrorStack} from '../../../util/validation.js'
import * as Sentry from '@sentry/node'
import Promise from 'bluebird'
import { Response } from 'express'
import _ from 'lodash'
import type { WithId } from 'mongodb'
import dbapi from '../../../db/api.js'
import type { GroupDocument } from '../../../db/documents.js'
import * as apiutil from '../../../util/apiutil.js'
import * as fake from '../../../dev/fakedevice.js'
import { compactId } from '../../../util/id.js'
import * as lockutil from '../../../util/lockutil.js'
import logger from '../../../util/logger.js'
import { encodeWatchToken,isAutomated } from '../../../util/watchutil.js'
import { accessTokenAuth } from '../helpers/securityHandlers.js'
import { useDevice,UseDeviceError } from '../helpers/useDevice.js'
import { deviceListFilter } from '../device-list-filter.js'
import type { ApiRequest } from '../types.js'
const log = logger.createLogger('api:controllers:devices')

/* ------------------------------------ PRIVATE FUNCTIONS ------------------------------- */
function filterGenericDevices(req: ApiRequest, res: Response, devices: WithId<import('../../../db/documents.js').DeviceDocument>[]) {
    if (req.headers.is_generator === '1') {
        apiutil.respond(res, 200, 'Devices Information', {
            devices: devices.map(function(device) {
                return apiutil.filterDevice(req, device)
            }).filter(function(dev) {
                return dev && !dev.remoteConnect
            })
        })
    }
    else {
        apiutil.respond(res, 200, 'Devices Information', {
            devices: devices.map(function(device) {
                return apiutil.filterDevice(req, device)
            })
        })
    }
}
type DeviceFilter = import('mongodb').Filter<import('../../../db/documents.js').DeviceDocument> | null
function getGenericDevices(req: ApiRequest, res: Response, filter: DeviceFilter, loadDevices: (groups: string[], fields: Record<string, number> | null, filter: DeviceFilter) => globalThis.Promise<WithId<import('../../../db/documents.js').DeviceDocument>[]>) {
    loadDevices(req.user.groups.subscribed, apiutil.prepareFieldsForMongoDb(req.query.fields), filter).then(function(devices) {
        let isGenerator = false // req.headers.is_generator === '1'
        if (isGenerator) {
            let count = 0
            const cb = (device: WithId<import('../../../db/documents.js').DeviceDocument> ) => {
                if (count === devices.length) {
                    filterGenericDevices(req, res, devices)
                    return
                }
                let adbPort = device.adbPort
                if (!adbPort) {
                    void dbapi.initiallySetAdbPort(device.serial)
                        .then(port => {
                            if (port) {
                                log.info('Applied adb port %s for %s', port, device.serial)
                                device.adbPort = port
                            }
                            else {
                                log.warn('Cant apply port for %s', device.serial)
                            }
                            count++
                            cb(devices[count])
                        })
                        .catch((err: unknown) => apiutil.internalError(res, 'Failed to set adb port: ', caughtErrorStack(err)))
                }
                else {
                    count++
                    cb(devices[count])
                }
            }
            cb(devices[count])
        }
        else {
            filterGenericDevices(req, res, devices)
        }
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to load device list: ', caughtErrorStack(err))
        })
}
function getDeviceFilteredGroups(serial: string, fields: string | undefined, bookingOnly: boolean) {
    return dbapi.getDeviceGroups(serial).then(function(groups) {
        return Promise.map(groups || [], function(group) {
            return !bookingOnly || !apiutil.isOriginGroup(group.class) ?
                group :
                'filtered'
        })
            .then(function(groups) {
                return _.without(groups, 'filtered').map(function(group) {
                    if (fields) {
                        return _.pick(apiutil.publishGroup(group), fields.split(','))
                    }
                    return apiutil.publishGroup(group)
                })
            })
    })
}
function extractStandardizableDevices(devices: import('../../../db/documents.js').DeviceDocument[]) {
    return dbapi.getTransientGroups().then(function(groups) {
        return Promise.map(devices, function(device) {
            return Promise.map(groups || [], function(group) {
                if (group.devices.indexOf(device.serial) > -1) {
                    return Promise.reject('booked')
                }
                return true
            })
                .then(function() {
                    return device
                })
                .catch(function(err) {
                    if (err !== 'booked') {
                        throw err
                    }
                    return err
                })
        })
            .then(function(devices) {
                return _.without(devices, 'booked')
            })
    })
}
function getStandardizableDevices(req: ApiRequest, res: Response, filter: DeviceFilter) {
    dbapi.loadDevicesByOrigin(req.user.groups.subscribed, apiutil.prepareFieldsForMongoDb(req.query.fields), filter).then(function(devices) {
        return extractStandardizableDevices(devices).then(function(devices) {
            filterGenericDevices(req, res, devices)
        })
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to load device list: ', caughtErrorStack(err))
        })
}
function removeDevice(serial: string, req: ApiRequest, res: Response) {
    const presentState = req.query.present
    const bookingState = req.query.booked
    const notesState = req.query.annotated
    const controllingState = req.query.controlled
    const anyPresentState = typeof presentState === 'undefined'
    const anyBookingState = typeof bookingState === 'undefined'
    const anyNotesState = typeof notesState === 'undefined'
    const anyControllingState = typeof controllingState === 'undefined'
    const lock: {user?: import('../../../db/documents.js').UserDocument; device?: import('../../../db/documents.js').DeviceDocument} = {}
    function deleteGroupDevice(email: string, id: string) {
        return dbapi.getUserGroup(email, id).then(function(group) {
            if (!group) {
                return 'not found'
            }
            if (group.devices.indexOf(serial) > -1) {
                return apiutil.isOriginGroup(group.class) ?
                    dbapi.removeOriginGroupDevice(group, serial) :
                    dbapi.removeGroupDevices(group, [serial])
            }
            return group
        })
    }
    function deleteDeviceInDatabase() {
        function wrappedDeleteDeviceInDatabase() {
            const result = {
                status: false,
                data: 'not deleted'
            }
            return dbapi.loadDeviceBySerial(serial).then(async function(device) {
                if (device && device.group.id === device.group.origin) {
                    return deleteGroupDevice(device.group.owner.email, device.group.id)

                        .then(async function(group) {
                            if (group !== 'not found') {
                                return dbapi.deleteDevice(serial).then(function() {
                                    result.status = true
                                    result.data = 'deleted'
                                })
                            }
                            return false
                        })
                }
                return false
            })
                .then(function() {
                    return result
                })
        }
        return apiutil.setIntervalWrapper(wrappedDeleteDeviceInDatabase, 10, Math.random() * 500 + 50)
    }
    return dbapi.lockDeviceByOrigin(req.user.groups.subscribed, serial).then(function(stats) {
        if (stats.modifiedCount === 0) {
            return apiutil.lightComputeStats(res, stats)
        }
        const device = lock.device = stats.changes[0].new_val
        if (!anyPresentState && device.present !== presentState ||
            !anyControllingState && (device.owner === null) === controllingState ||
            !anyNotesState &&
                (typeof device.notes !== 'undefined' && device.notes !== '') !== notesState ||
            !anyBookingState && (device.group.id !== device.group.origin && !bookingState ||
                device.group.class === apiutil.STANDARD && bookingState)) {
            return 'unchanged'
        }
        if (device.group.class === apiutil.STANDARD) {
            return deleteDeviceInDatabase()
        }
        return dbapi.getDeviceTransientGroups(serial).then(function(groups) {
            if (groups?.length && !anyBookingState && !bookingState) {
                return 'unchanged'
            }
            return Promise.each(groups || [], function(group) {
                return deleteGroupDevice(group.owner.email, group.id)
            })
                .then(function() {
                    if (!groups?.length && !anyBookingState && bookingState) {
                        return 'unchanged'
                    }
                    return deleteDeviceInDatabase()
                })
        })
    })
        .finally(function() {
            void lockutil.unlockDevice(lock)
        })
}

/* ------------------------------------ PUBLIC FUNCTIONS ------------------------------- */
function getDevices(req: ApiRequest, res: Response) {
    const target = req.query.target
    let filter: DeviceFilter
    try {
        filter = deviceListFilter(req)
    }
    catch (err) {
        return apiutil.respond(res, 400, err instanceof Error ? err.message : 'Bad Request')
    }
    switch (target) {
    case apiutil.BOOKABLE:
        getGenericDevices(req, res, filter, dbapi.loadBookableDevices)
        break
    case apiutil.ORIGIN:
        getGenericDevices(req, res, filter, dbapi.loadDevicesByOrigin)
        break
    case apiutil.STANDARD:
        getGenericDevices(req, res, filter, dbapi.loadStandardDevices)
        break
    case apiutil.STANDARDIZABLE:
        getStandardizableDevices(req, res, filter)
        break
    default:
        getGenericDevices(req, res, filter, dbapi.loadDevices)
    }
}
function getDeviceBySerial(req: ApiRequest, res: Response) {
    const serial = req.params.serial
    const fields = req.query.fields
    dbapi.loadDevice(req.user.groups.subscribed, serial)
        .then((device ) => {
            if (!device) {
                return res.status(404).json({
                    success: false,
                    description: 'Device not found'
                })
            }
            let responseDevice: Partial<import('../../../db/documents.js').DeviceDocument> | null = apiutil.publishDevice(device, req)
            if (fields) {
                responseDevice = _.pick(device, fields.split(','))
            }
            res.json({
                success: true,
                description: 'Device Information',
                device: responseDevice
            })
        })
        .catch(function(err) {
            log.error('Failed to load device "%s": %s', serial, caughtErrorStack(err))
            apiutil.respond(res, 500, 'Failed to load device', {deviceSerial: serial})
        })
}
function getDeviceSize(req: ApiRequest, res: Response) {
    const serial = req.params.serial
    return dbapi.getDeviceDisplaySize(serial)
        .then(display => {
            // An unknown device, or one that never reported a display, has no size
            return res.status(200).json(display ?? {height: 0, width: 0, scale: 0})
        })
        .catch(function(err) {
            log.info('Failed to get device size: %s', caughtErrorStack(err))
            return res.status(200).json({height: 0, width: 0, scale: 0})
        })
}
function getDeviceGroups(req: ApiRequest, res: Response) {
    const serial = req.params.serial
    const fields = req.query.fields
    dbapi.loadDevice(req.user.groups.subscribed, serial).then(function(groups) {
        return groups
    })
        .then(function(devices) {
            if (!devices) {
                apiutil.respond(res, 404, 'Not Found (device)')
            }
            else {
                return getDeviceFilteredGroups(serial, fields, false)
                    .then(function(groups) {
                        return apiutil.respond(res, 200, 'Groups Information', {groups: groups})
                    })
            }
        })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to get device groups: ', caughtErrorStack(err))
        })
}
function getDeviceOwner(req: ApiRequest, res: Response) {
    const serial = req.params.serial
    return dbapi.getDeviceGroupOwner(serial)
        .then(response => {
            if (!response) {
                return res.status(404).json({
                    success: false,
                    description: 'Device not found'
                })
            }
            return res.status(200).json(response)
        })
        .catch(function(err) {
            log.info('Failed to get device owner: %s', caughtErrorStack(err))
            apiutil.respond(res, 500, 'Failed to get device owner')
        })
}
// A short-lived token for watching the screen of a device under automation, without taking it
function getDeviceWatchToken(req: ApiRequest, res: Response) {
    const serial = req.params.serial
    return dbapi.loadDevice(req.user.groups.subscribed, serial)
        .then((device ) => {
            if (!device) {
                return apiutil.respond(res, 404, 'Not Found (device)')
            }
            if (!isAutomated(device)) {
                return apiutil.respond(res, 403, 'Forbidden (device is not under automation)')
            }
            return apiutil.respond(res, 200, 'Watch token', {
                token: encodeWatchToken(req.user.email, serial, req.options.secret)
            })
        })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to issue a watch token for device "%s": ', serial, caughtErrorStack(err))
        })
}
function getDeviceType(req: ApiRequest, res: Response) {
    const serial = req.params.serial
    return dbapi.getDeviceType(serial)
        .then(deviceType => {
            // Only iOS devices report a type (iPhone, iPad, Apple TV)
            return res.status(200).json({deviceType: deviceType ?? null})
        })
        .catch(function(err) {
            log.info('Failed to get device type: %s', caughtErrorStack(err))
            return res.status(200).json({deviceType: null})
        })
}
function getDeviceBookings(req: ApiRequest, res: Response) {
    const serial = req.params.serial
    const fields = req.query.fields
    dbapi.loadDevice(req.user.groups.subscribed, serial).then(function(groups) {
        return groups
    })
        .then(function(devices) {
            if (!devices) {
                apiutil.respond(res, 404, 'Not Found (device)')
            }
            else {
                return getDeviceFilteredGroups(serial, fields, true)
                    .then(function(bookings) {
                        apiutil.respond(res, 200, 'Bookings Information', {bookings: bookings})
                    })
            }
        })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to get device bookings: ', caughtErrorStack(err))
        })
}
function addOriginGroupDevices(req: ApiRequest, res: Response) {
    const serials = apiutil.getBodyParameter(req.body, 'serials')
    const fields = req.query.fields
    const target = apiutil.getQueryParameter(req.query.redirected) ? 'device' : 'devices'

    async function askUpdateDeviceOriginGroup(group: GroupDocument, serial: string) {
        log.info('[addOriginGroupDevices] Ask to update device origin group [serial: "%s", group: "%s"]', serial, group.id)
        const signature = compactId()
        const result = await dbapi.updateDeviceOriginGroup(serial, group, signature)

        if (result) {
            log.info('[addOriginGroupDevices] Successfully updated device origin group [serial: "%s", group: "%s"]', serial, group.id)

            const device = await dbapi.loadDeviceBySerial(serial)
            if (fields) {
                return _.pick(apiutil.publishDevice(device, req), fields.split(','))
            }

            return apiutil.publishDevice(device, req)
        }
    }

    function updateDeviceOriginGroup(group: GroupDocument, serial: string) {
        log.info('[addOriginGroupDevices] Add device %s to origin group %s', serial, group.id)
        const lock: {user?: import('../../../db/documents.js').UserDocument; device?: import('../../../db/documents.js').DeviceDocument} = {}
        return dbapi.lockDeviceByOrigin(req.user.groups.subscribed, serial).then(async function(stats) {
            if (stats.modifiedCount === 0) {
                return apiutil.lightComputeStats(res, stats)
            }
            lock.device = stats.changes[0].new_val
            return dbapi.isUpdateDeviceOriginGroupAllowed(serial, group)
                .then(function(updatingAllowed) {
                    if (!updatingAllowed) {
                        log.error('[addOriginGroupDevices] Device group editing is not allowed %s %s', serial, group.id)
                        apiutil.respond(res, 403, 'Forbidden (device is currently booked)')
                        return Promise.reject('booked')
                    }
                    return askUpdateDeviceOriginGroup(group, serial)
                })
        })
            .finally(function() {
                void lockutil.unlockDevice(lock)
            })
    }
    function updateDevicesOriginGroup(group: WithId<GroupDocument>, serials: string[]) {
        let results: unknown[] = []
        return Promise.each(serials, function(serial: string) {
            return updateDeviceOriginGroup(group, serial).then(function(result) {
                results.push(result)
            })
        })
            .then(function() {

                const result: Record<string, unknown> = target === 'device' ? {device: {}} : {devices: []}
                results = _.without(results, 'unchanged')
                if (!results.length) {
                    return apiutil.respond(res, 200, `Unchanged (${target})`, result)
                }
                results = _.without(results, 'not found')
                if (!results.length) {
                    return apiutil.respond(res, 404, `Not Found (${target})`)
                }
                if (target === 'device') {
                    result.device = results[0]
                }
                else {
                    result.devices = results
                }
                return apiutil.respond(res, 200, `Updated (${target})`, result)
            })
            .catch(function(err) {
                if (err !== 'booked' && err !== 'timeout' && err !== 'busy') {
                    throw err
                }
            })
    }

    return dbapi.getUserGroup(req.user.email, req.params.id).then(async function(group) {
        log.info('[addOriginGroupDevices] Add devices to origin group with id: %s [%s | %s]', group?.id, group?.name, group?.class)
        if (!group) {
            return false
        }

        if (!apiutil.isOriginGroup(group.class)) {
            return apiutil.respond(res, 400, 'Bad Request (this group cannot act as an origin one)')
        }
        if (typeof serials !== 'undefined') {
            return updateDevicesOriginGroup(group, _.without(serials.split(','), '').filter(function(serial: string) {
                return group.devices.indexOf(serial) < 0
            }))
        }

        log.info('[addOriginGroupDevices] Serials list is not specified')
        return dbapi.loadDevicesByOrigin(req.user.groups.subscribed).then(function(devices) {
            if (group.class === apiutil.BOOKABLE) {
                return devices
            }
            return extractStandardizableDevices(devices)
        })
            .then(function(devices) {
                const serials: string[] = []
                devices.forEach(function(device) {
                    if (group.devices.indexOf(device.serial) < 0) {
                        serials.push(device.serial)
                    }
                })
                return updateDevicesOriginGroup(group, serials)
            })
    })
        .catch(function(err) {
            apiutil.internalError(res, `Failed to update ${target} origin group: `, caughtErrorStack(err))
        })
}
function addOriginGroupDevice(req: ApiRequest, res: Response) {
    apiutil.redirectApiWrapper('serial', addOriginGroupDevices, req, res)
}
function removeOriginGroupDevices(req: ApiRequest, res: Response) {
    return dbapi.getUserGroup(req.user.email, req.params.id).then(async function(group) {
        if (!group) {
            return false
        }

        if (!apiutil.checkBodyParameter(req.body, 'serials')) {
            req.body = {serials: group.devices.join()}
        }
        return dbapi.getRootGroup().then(function(group) {
            req.params.id = group?.id
            return addOriginGroupDevices(req, res)
        })
    })
}
function removeOriginGroupDevice(req: ApiRequest, res: Response) {
    apiutil.redirectApiWrapper('serial', removeOriginGroupDevices, req, res)
}
function putDeviceInfoBySerial(req: ApiRequest, res: Response) {
    const serial = req.params.serial
    const body = req.body
    return dbapi.loadDeviceBySerial(serial)
        .then(async(data) => {
            if (!data) {
                return apiutil.respond(res, 404, `Not Found (${serial})`)
            }
            const updates: PromiseLike<unknown>[] = []
            // Update fields based on given body
            if (_.has(body, 'note')) {
                updates.push(dbapi.setDeviceNote(serial, body.note))
            }
            if (_.has(body, 'status')) {
                switch (body.status) {
                case 'Disconnected':
                    updates.push(dbapi.setDeviceAbsent(serial))
                    break
                case 'Unhealthy':
                    updates.push(dbapi.saveDeviceStatus(serial, 7))
                    break
                default:
                    apiutil.respond(res, 400, 'Unknown status requested')
                    break
                }
            }
            if (updates.length === 0) {
                return apiutil.respond(res, 400, 'No content to update')
            }
            return Promise.all(updates)
                .then(function() {
                    apiutil.respond(res, 200)
                })
        })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to update device: ', caughtErrorStack(err))
        })
}
function deleteDevices(req: ApiRequest, res: Response) {
    const serials = apiutil.getBodyParameter(req.body, 'serials')
    const target = apiutil.getQueryParameter(req.query.redirected) ? 'device' : 'devices'
    function removeDevices(serials: string[]) {
        let results: unknown[] = []
        return Promise.each(serials, function(serial: string) {
            return removeDevice(serial, req, res).then(function(result) {
                if (result === 'not deleted') {
                    apiutil.respond(res, 503, 'Server too busy [code: 2], please try again later')
                    return Promise.reject('busy')
                }
                return results.push(result)
            })
        })
            .then(function() {
                results = _.without(results, 'unchanged')
                if (!results.length) {
                    return apiutil.respond(res, 200, `Unchanged (${target})`)
                }
                if (!_.without(results, 'not found').length) {
                    return apiutil.respond(res, 404, `Not Found (${target})`)
                }
                return apiutil.respond(res, 200, `Deleted (${target})`)
            })
            .catch(function(err) {
                if (err !== 'busy') {
                    throw err
                }
            })
    }
    (function() {
        if (typeof serials === 'undefined') {
            return dbapi.loadDevicesByOrigin(req.user.groups.subscribed).then(function(devices) {
                return removeDevices(devices.map(function(device) {
                    return device.serial
                }))
            })
        }
        else {
            return removeDevices(_.without(serials.split(','), ''))
        }
    })()
        .catch(function(err) {
            apiutil.internalError(res, `Failed to delete ${target}: `, caughtErrorStack(err))
        })
}
function putDeviceBySerial(req: ApiRequest, res: Response) {
    apiutil.redirectApiWrapper('serial', putDeviceInfoBySerial, req, res)
}
function deleteDevice(req: ApiRequest, res: Response) {
    apiutil.redirectApiWrapper('serial', deleteDevices, req, res)
}
function updateStorageInfo(req: ApiRequest, res: Response) {
    const serial = req.params.serial
    const storageId = req.query.storageId
    const place = req.query.place
    const adbPort = parseInt(req.query.adbPort ?? '', 10)
    dbapi.loadDeviceBySerial(serial)
        .then((data) => {
            if (data) {
                // Answer once the writes are done, so that a failed one is reported, not lost
                return globalThis.Promise.all([
                    storageId ? dbapi.setDeviceStorageId(serial, storageId) : undefined,
                    place ? dbapi.setDevicePlace(serial, place) : undefined,
                    adbPort ? dbapi.setAdbPort(serial, adbPort) : undefined,
                ]).then(() => apiutil.respond(res, 200, 'Device info updated'))
            }
            else {
                apiutil.respond(res, 400, 'Device is not exist')
            }
        })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to update device: ', caughtErrorStack(err))
        })
}
function getAdbRange(req: ApiRequest, res: Response) {
    apiutil.respond(res, 200, 'Selected adb range', {adbRange: dbapi.getAdbRange()})
}
function renewAdbPort(req: ApiRequest, res: Response) {
    const serial = req.params.serial
    dbapi.initiallySetAdbPort(serial)
        .then(port => {
            if (port) {
                log.info('Applied adb port ' + port + ' for ' + serial)
                apiutil.respond(res, 200, 'Adb port updated', {port: port})
            }
            else {
                log.warn('Cant apply port for ' + serial)
                apiutil.respond(res, 200, 'Adb port update failed', {port: null})
            }
        })
        .catch((err: unknown) => apiutil.internalError(res, 'Failed to renew adb port: ', caughtErrorStack(err)))
}

async function generateFakeDevice(req: ApiRequest, res: Response) {
    if (!req.options?.allowFakeDevices) {
        return apiutil.respond(res, 404, 'Not Found (fake devices are disabled, start the api unit with --allow-fake-devices)')
    }
    const number = Math.min(Math.max(Number(req.query.number) || 1, 1), 1000)
    try {
        for (let i = 0; i < number; i++) {
            const serial = await fake.generate('fake-device')
            log.info('Created fake device "%s"', serial)
        }
        apiutil.respond(res, 200, 'Fake devices generated')
    }
    catch (err: unknown) {
        log.error('Fake device creation had an error: %s', caughtErrorStack(err))
        apiutil.respond(res, 500, 'Fake devices generation failed')
    }
}

async function useDeviceByUser(req: ApiRequest, res: Response) {
    try {
        const auth = await accessTokenAuth(req).catch(err => {
            res.status(err.status).json({message: formatCaughtError(err)})
        })

        if (!auth) {
            return
        }

        const user = await dbapi.loadUser(req.body.email)
        const device = await dbapi.loadDevice(user?.groups?.subscribed ?? [], req.params.serial)
        if (!user || !device) {
            return apiutil.respond(res, 404, 'Device not found')
        }
        const remoteConnectUrl = await useDevice({
            user, device, log,
            usage: null,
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

export { addOriginGroupDevice,addOriginGroupDevices,deleteDevice,deleteDevices,generateFakeDevice,getAdbRange,getDeviceBookings,getDeviceBySerial,getDeviceGroups,getDeviceOwner,getDevices,getDeviceSize,getDeviceType,getDeviceWatchToken,putDeviceBySerial,removeOriginGroupDevice,removeOriginGroupDevices,renewAdbPort,updateStorageInfo,useDeviceByUser }
export default {
    getDevices: getDevices,
    putDeviceBySerial: putDeviceBySerial,
    getDeviceBySerial: getDeviceBySerial,
    getDeviceSize: getDeviceSize,
    getDeviceWatchToken: getDeviceWatchToken,
    getDeviceOwner: getDeviceOwner,
    getDeviceGroups: getDeviceGroups,
    getDeviceType: getDeviceType,
    getDeviceBookings: getDeviceBookings,
    addOriginGroupDevice: addOriginGroupDevice,
    addOriginGroupDevices: addOriginGroupDevices,
    removeOriginGroupDevice: removeOriginGroupDevice,
    removeOriginGroupDevices: removeOriginGroupDevices,
    deleteDevice: deleteDevice,
    deleteDevices: deleteDevices,
    updateStorageInfo: updateStorageInfo,
    getAdbRange: getAdbRange,
    renewAdbPort: renewAdbPort,
    generateFakeDevice: generateFakeDevice,
    useDeviceByUser: useDeviceByUser
}
