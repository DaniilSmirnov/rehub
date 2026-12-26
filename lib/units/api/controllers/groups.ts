interface BookingConflict {devices: string[]; date: {start: Date; stop: Date}; group: string; owner: GroupDocument['owner']}
import type { GroupDocument } from '../../../db/documents.js'
import { compactId } from '../../../util/id.js'
import type { ApiRequest } from '../types.js'
import { deriveRequest } from '../types.js'
/**
 * Copyright 2024 contains code contributed by V Kontakte LLC, authors: Daniil Smirnov, Egor Platonov, Aleksey Chistov - Licensed under the Apache license 2.0
 **/

import { Response } from 'express'
import _ from 'lodash'
import { WithId } from 'mongodb'
import AllModel from '../../../db/models/all/index.js'
import GroupModel from '../../../db/models/group/index.js'
import UserModel from '../../../db/models/user/index.js'
import DeviceModel from '../../../db/models/device/index.js'
import * as apiutil from '../../../util/apiutil.js'
import { isOriginGroup } from '../../../util/apiutil.js'
import lockutil from '../../../util/lockutil.js'
import logger from '../../../util/logger.js'
import {background} from '../../../util/background.js'
import usersapi from './users.js'
const log = logger.createLogger('groups-controller:')

/* ---------------------------------- PRIVATE FUNCTIONS --------------------------------- */
function groupApiWrapper(email: string, fn: import("../types.js").ApiHandler, req: ApiRequest, res: Response) {
    UserModel.loadUser(email).then(function(user) {
        if (!user) {
            apiutil.respond(res, 404, 'Not Found (user)')
        }
        else {
            req.user = user
            fn(req, res)
        }
    }).catch(function(err) {
        apiutil.internalError(res, 'Failed to wrap "%s": ', fn.name, err.stack)
    })
}

function getDevice(req: ApiRequest, serial: string) {
    return DeviceModel.loadDeviceBySerial(serial).then(function(device) {
        if (!device) {
            throw new Error(`Device not found in devices: ${serial}`)
        }
        return apiutil.filterDevice(req, device)
    })
}

function checkConflicts(id: string, devices: string[], dates: GroupDocument['dates']) {
    function computeConflicts(conflicts: BookingConflict[], liteGroup: Pick<GroupDocument, 'id' | 'devices' | 'dates'>, otherGroup: WithId<GroupDocument>) {
        if (otherGroup.id !== liteGroup.id) {
            const devices = _.intersection(liteGroup.devices, otherGroup.devices)
            if (devices.length) {
                for (let liteGroupDate of liteGroup.dates) {
                    for (let otherGroupDate of otherGroup.dates) {
                        if (liteGroupDate.start < otherGroupDate.stop &&
                            liteGroupDate.stop > otherGroupDate.start) {
                            conflicts.push({
                                devices: devices,
                                date: {
                                    start: new Date(Math.max(liteGroupDate.start.getTime(), otherGroupDate.start.getTime())),
                                    stop: new Date(Math.min(liteGroupDate.stop.getTime(), otherGroupDate.stop.getTime()))
                                },
                                group: otherGroup.name,
                                owner: otherGroup.owner
                            })
                        }
                    }
                }
            }
        }
    }

    return GroupModel.getTransientGroups().then(function(groups) {
        const conflicts: BookingConflict[] = []
        groups?.forEach(function(otherGroup) {
            computeConflicts(conflicts, {id: id, devices: devices, dates: dates}, otherGroup)
        })
        return conflicts
    })
}
function checkSchedule(res: Response, oldGroup: WithId<GroupDocument>|null, _class: string, email: string, repetitions: number, privilege: string, start: Date, stop: Date) {
    if (oldGroup && oldGroup.devices.length &&
        (apiutil.isOriginGroup(_class) && !apiutil.isOriginGroup(oldGroup.class) ||
            apiutil.isOriginGroup(oldGroup.class) && !apiutil.isOriginGroup(_class))) {
        apiutil.respond(res, 403, 'Forbidden (unauthorized class while device list is not empty)')
        return Promise.resolve(false)
    }
    if (apiutil.isAdminGroup(_class) && privilege === apiutil.USER) {
        apiutil.respond(res, 403, 'Forbidden (unauthorized class)')
        return Promise.resolve(false)
    }
    if (isNaN(start.getTime())) {
        apiutil.respond(res, 400, 'Bad Request (Invalid startTime format)')
        return Promise.resolve(false)
    }
    if (isNaN(stop.getTime())) {
        apiutil.respond(res, 400, 'Bad Request (Invalid stopTime format)')
        return Promise.resolve(false)
    }
    if (start >= stop) {
        apiutil.respond(res, 400, 'Bad Request (Invalid life time: startTime >= stopTime)')
        return Promise.resolve(false)
    }
    if ((stop.getTime() - start.getTime()) > apiutil.CLASS_DURATION[_class]) {
        apiutil.respond(res, 400, 'Bad Request (Invalid Life time & class combination: life time > class duration)')
        return Promise.resolve(false)
    }
    switch (_class) {
    case apiutil.BOOKABLE:
    case apiutil.STANDARD:
    case apiutil.ONCE:
        if (repetitions !== 0) {
            apiutil.respond(res, 400, 'Bad Request (Invalid class & repetitions combination)')
            return Promise.resolve(false)
        }
        break
    default:
        if (repetitions === 0) {
            apiutil.respond(res, 400, 'Bad Request (Invalid class & repetitions combination)')
            return Promise.resolve(false)
        }
        break
    }
    return UserModel.loadUser(email).then(function(owner) {
        if (owner && repetitions > owner.groups.quotas.repetitions) {
            apiutil.respond(res, 400, 'Bad Request (Invalid repetitions value)')
            return false
        }
        return true
    })
}

/* ---------------------------------- PUBLIC FUNCTIONS ------------------------------------- */
function addGroupDevices(req: ApiRequest, res: Response) {
    const serials = apiutil.getBodyParameter(req.body, 'serials')
    const target = apiutil.getQueryParameter(req.query.redirected) ? 'device' : 'devices'
    let amount = apiutil.getBodyParameter(req.body, 'amount') // todo: QA-9976
    if (amount) {
        amount = Number(amount)
    }

    let needAmount = apiutil.getBodyParameter(req.body, 'needAmount')
    if (needAmount) {
        if (typeof needAmount === 'string') {
            needAmount = needAmount === 'true'
        }
    }
    else {
        needAmount = false
    }

    let isInternal = apiutil.getBodyParameter(req.body, 'isInternal')
    if (isInternal) {
        if (typeof isInternal === 'string') {
            isInternal = isInternal === 'true'
        }
    }
    else {
        isInternal = false
    }

    const abi = apiutil.getBodyParameter(req.body, 'abi')
    const model = apiutil.getBodyParameter(req.body, 'model')
    const version = apiutil.getBodyParameter(req.body, 'version')
    const sdk = apiutil.getBodyParameter(req.body, 'sdk')
    const type = apiutil.getBodyParameter(req.body, 'type')
    let filters = apiutil.getBodyParameter(req.body, 'filters')
    if (!filters) {
        filters = {abi: abi, model: model, version: version, sdk: sdk, type: type}
    }
    const id = req.params.id
    let email: string | null = null

    function _addGroupDevices(group: WithId<GroupDocument>, serials: string[]) {
        return GroupModel.addGroupDevices(group, serials)
            .then(async(autotestsGroup) => {
                const now = new Date()

                if (GroupModel.checkDatesOverlaps(
                    {dates: [{start: now, stop: now}]}
                    , [autotestsGroup]
                )) {
                    await AllModel.updateDevicesCurrentGroup(autotestsGroup?.devices, autotestsGroup)
                }

                if (isInternal) {
                    return DeviceModel.loadDevicesBySerials(autotestsGroup?.devices)
                        .then(devices => apiutil.respond(res, 200, `Added (group ${target})`, {
                            group: {
                                id: autotestsGroup?.id,
                                devices: devices
                            }
                        }))
                }
                else {
                    apiutil.respond(res, 200, `Added (group ${target})`, {group: apiutil.publishGroup(autotestsGroup)})
                }
            })
            .catch(function(err) {
                log.error(err)
                if (err === 'quota is reached') {
                    apiutil.respond(res, 403, 'Forbidden (groups duration quota is reached)')
                    background(log, 'deleteGroups', deleteGroups(deriveRequest(req, {
                        body: {
                            ids: group.id
                        },
                        user: req.user,
                        query: {
                            redirected: true
                        },
                        options: req.options
                    }), res))
                }
                else if (err === 'dates overlap') {
                    apiutil.respond(res, 403, 'Forbidden (device(s) are busy in the required schedule period)')
                }
                else if (Array.isArray(err)) {
                    apiutil.respond(res, 409, 'Conflicts Information', {conflicts: err})
                    background(log, 'deleteGroups', deleteGroups(deriveRequest(req, {
                        body: {
                            ids: group.id
                        },
                        user: req.user,
                        query: {
                            redirected: true
                        },
                        options: req.options
                    }), res))
                }
                else {
                    apiutil.internalError(res, 'Failed to add device: ', err.stack)
                }
            })
    }

    GroupModel.getUserGroup(req.user.email, id).then(function(group) {
        if (!group) {
            apiutil.respond(res, 404, 'Not Found (group)')
            return
        }

        if (!apiutil.hasGroupEditPermission(group, req.user)) {
            // apiutil.respond(res, 403, 'Forbidden (unauthorized)')
            email = group.owner.email
            return
        }

        if (apiutil.isOriginGroup(group.class)) {
            return apiutil.respond(res, 400, 'Bad Request (use admin API for bookable/standard groups)')
        }

        if (typeof serials === 'undefined' && typeof amount === 'undefined') {
            return GroupModel.getGroups({id: {$in: req.user.groups.subscribed}}).then(function(groups) {
                let exclude: string[] = []
                const serials = groups?.flatMap(g => {
                    if (!g.devices?.length) {
                        return []
                    }

                    if (!isOriginGroup(g.class)) {
                        const stop = new Date(g.dates[0].stop || '')
                        const start = new Date(g.dates[0].start || '')

                        if ((
                            start < group.dates[0].start &&
                                stop > group.dates[0].start
                        ) || (
                            start > group.dates[0].start &&
                                start < group.dates[0].stop
                        )) {
                            exclude = _.union(exclude, g.devices)
                            return []
                        }
                    }

                    return g.devices.filter((serial: string) =>
                        !group.devices.includes(serial) && !exclude.includes(serial)
                    )
                }) || []
                return _addGroupDevices(group, serials)
            })
        }
        if (serials) {
            return _addGroupDevices(group, _.difference(_.without(serials.split(','), ''), group.devices))
        }
        if (amount) {
            return AllModel.loadBookableDevicesWithFiltersLock(req.user.groups.subscribed, filters, function(devices) {
                const serials = devices?.map(device => device.serial) || []
                if ((serials.length > 0 && !needAmount) || (needAmount && serials.length === amount)) {
                    return _addGroupDevices(group, serials)
                }
                else {
                    apiutil.respond(res, 409, 'Cant create group. Not enough free devices')
                    background(log, 'deleteGroups', deleteGroups(deriveRequest(req, {
                        body: {
                            ids: group.id
                        },
                        user: req.user,
                        query: {
                            redirected: true
                        },
                        options: req.options
                    }), res))
                }
            }, amount)
        }
    })
        .catch(function(err) {
            apiutil.internalError(res, `Failed to add group ${target}: `, err.stack)
        })
        .finally(() => {
            if (email) {
                groupApiWrapper(email, addGroupDevices, req, res)
            }
        })
}
function addGroupDevice(req: ApiRequest, res: Response) {
    apiutil.redirectApiWrapper('serial', addGroupDevices, req, res)
}
function removeGroupDevices(req: ApiRequest, res: Response) {
    const id = req.params.id
    const serials = apiutil.getBodyParameter(req.body, 'serials')
    const target = apiutil.getQueryParameter(req.query.redirected) ? 'device' : 'devices'
    const isInternal = req.isInternal

    GroupModel.getUserGroup(req.user.email, id).then(async function(group) {
        if (!group) {
            apiutil.respond(res, 404, 'Not Found (group)')
            return
        }

        if (apiutil.isOriginGroup(group.class)) {
            return apiutil.respond(res, 400, 'Bad Request (use admin API for bookable/standard groups)')
        }

        if (!apiutil.hasGroupEditPermission(group, req.user)) {
            apiutil.respond(res, 403, 'Forbidden (unauthorized)')
            return
        }

        let serialsToRemove = group.devices
        if (typeof serials !== 'undefined') {
            serialsToRemove = _.without(serials.split(','), '')
        }

        if (!serialsToRemove.length) {
            return apiutil.respond(res, 200, `Unchanged (group ${target})`, {group: {}})
        }

        serialsToRemove = _.intersection(serialsToRemove, group.devices)
        if (!serialsToRemove.length) {
            return apiutil.respond(res, 404, `Not Found (group ${target})`)
        }

        return GroupModel.removeGroupDevices(group, serialsToRemove).then(function(group) {
            if (group?.class === apiutil.ONCE) {
                return AllModel.updateDevicesCurrentGroupFromOrigin(serialsToRemove).then(() => {
                    if (isInternal) {
                        return true
                    }
                    else {
                        apiutil.respond(res, 200, `Removed (group ${target})`, {group: apiutil.publishGroup(group)})
                    }
                })
            }
            else {
                apiutil.respond(res, 200, `Removed (group ${target})`, {group: apiutil.publishGroup(group)})
            }
        })
    })
        .catch(function(err) {
            apiutil.internalError(res, `Failed to delete group ${target}: `, err.stack)
        })
}

function removeGroupDevice(req: ApiRequest, res: Response) {
    apiutil.redirectApiWrapper('serial', removeGroupDevices, req, res)
}

function getGroupDevice(req: ApiRequest, res: Response) {
    const id = req.params.id
    const serial = req.params.serial
    GroupModel.getUserGroup(req.user.email, id).then(function(group) {
        if (!group) {
            apiutil.respond(res, 404, 'Not Found (group)')
        }
        else if (group.devices.indexOf(serial) < 0) {
            apiutil.respond(res, 404, 'Not Found (device)')
        }
        else {
            getDevice(req, serial).then(function(device) {
                apiutil.respond(res, 200, 'Device Information', {device: device})
            }).catch(function(err) {
                apiutil.internalError(res, 'Failed to get group device: %s', err, err.stack)
            })
        }
    }).catch(function(err) {
        apiutil.internalError(res, 'Failed to get group device: ', err.stack)
    })
}
function getGroupUser(req: ApiRequest, res: Response) {
    const id = req.params.id
    const email = req.params.email
    GroupModel.getUserGroup(req.user.email, id).then(function(group) {
        if (!group) {
            apiutil.respond(res, 404, 'Not Found (group)')
        }
        else if (group.users.indexOf(email) < 0) {
            apiutil.respond(res, 404, 'Not Found (user)')
        }
        else {
            usersapi.getUserByEmail(req, res)
        }
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to get group user: ', err.stack)
        })
}
function getGroupUsers(req: ApiRequest, res: Response) {
    const id = req.params.id
    GroupModel.getUserGroup(req.user.email, id).then(function(group) {
        if (!group) {
            apiutil.respond(res, 404, 'Not Found (group)')
        }
        else {
            return Promise.all(group.users.map(function(email: string) {
                return usersapi.getUserInfo(req, email).then(function(user) {
                    return user || Promise.reject(`Group user not found: ${email}`)
                })
            })).then(function(users) {
                apiutil.respond(res, 200, 'Users Information', {users: users})
            })
        }
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to get group users: ', err.stack)
        })
}

function removeGroupUsers(req: ApiRequest, res: Response) {
    const id = req.params.id
    const emails = apiutil.getBodyParameter(req.body, 'emails')
    const target = apiutil.getQueryParameter(req.query.redirected) ? 'user' : 'users'

    function removeGroupUser(email: string, group: WithId<GroupDocument>, rootGroup: WithId<GroupDocument>) {
        if (group.users.indexOf(email) < 0) {
            return Promise.resolve('not found')
        }
        if (email === rootGroup.owner.email || email === group.owner.email) {
            return Promise.resolve('forbidden')
        }
        const lock: {user?: import('../../../db/documents.js').UserDocument; device?: import('../../../db/documents.js').DeviceDocument} = {}
        return AllModel.lockUser(email).then(function(stats) {
            if (stats.modifiedCount === 0) {
                return apiutil.lightComputeStats(res, stats)
            }
            lock.user = stats.changes[0].new_val
            return GroupModel.isRemoveGroupUserAllowed(email, group)
                .then(function(isAllowed) {
                    return isAllowed ? GroupModel.removeGroupUser(id, email) : 'forbidden'
                })
        })
            .finally(function() {
                void lockutil.unlockUser(lock)
            })
    }

    GroupModel.getUserGroup(req.user.email, id).then(async function(group) {
        if (!group) {
            // apiutil.respond(res, 404, 'Not Found (group)')
            return false
        }

        return GroupModel.getRootGroup().then(function(rootGroup) {
            const emailsToRemove = !emails ? group.users : emails.split(',')?.filter((email: string ) => !!email)

            return Promise.all(emailsToRemove?.map((email: string ) => removeGroupUser(email, group, rootGroup))).then(async results => {
                if (!results.length) {
                    return apiutil.respond(res, 200, `Unchanged (group ${target})`, {group: {}})
                }
                results = _.without(results, 'not found')
                if (!results.length) {
                    return apiutil.respond(res, 404, `Not Found (group ${target})`)
                }
                if (!_.without(results, 'forbidden').length) {
                    return apiutil.respond(res, 403, `Forbidden (group ${target})`)
                }
                return GroupModel.getGroup(id).then(function(group) {
                    apiutil.respond(res, 200, `Removed (group ${target})`, {
                        group: apiutil.publishGroup(group)
                    })
                })
            }).catch(function(err: unknown) {
                if (err !== 'busy') {
                    throw err
                }
            })
        })

    })
        .catch(function(err) {
            apiutil.internalError(res, `Failed to remove group ${target}: `, err.stack)
        })
}

function removeGroupUser(req: ApiRequest, res: Response) {
    apiutil.redirectApiWrapper('email', removeGroupUsers, req, res)
}

function addGroupUsers(req: ApiRequest, res: Response) {
    const id = req.params.id
    const emails = apiutil.getBodyParameter(req.body, 'emails')
    const target = apiutil.getQueryParameter(req.query.redirected) ? 'user' : 'users'
    async function addGroupUser(email: string) {
        // Locking an unknown user would retry for seconds and fail: report it instead
        if (!await UserModel.loadUser(email)) {
            log.error('User with email ' + email + " doesn't exist")
            return 'User with email ' + email + " doesn't exist"
        }
        const lock: {user?: import('../../../db/documents.js').UserDocument; device?: import('../../../db/documents.js').DeviceDocument} = {}
        return AllModel.lockUser(email)
            .then(function(stats) {
                if (stats.modifiedCount === 0) {
                    return apiutil.lightComputeStats(res, stats)
                }
                lock.user = stats.changes[0].new_val
                return GroupModel.addGroupUser(id, email)
            })
            .finally(function() {
                void lockutil.unlockUser(lock)
            })
    }

    function _addGroupUsers(emails: string[]) {
        let results: unknown[] = []

        return emails.reduce((promise, email: string) => {
            return promise.then(() => {
                return addGroupUser(email).then(function(result) {
                    results.push(result)
                })
            })
        }, Promise.resolve())
            .then(async function() {
                if (!_.without(results, 'unchanged').length) {
                    return apiutil.respond(res, 200, `Unchanged (group ${target})`, {group: {}})
                }
                if (!_.without(results, 'not found').length) {
                    return apiutil.respond(res, 404, `Not Found (group ${target})`)
                }
                if (_.findIndex(results, str => typeof str === 'string' && str.includes("doesn't exist")) !== -1) {
                    return GroupModel.getGroup(id).then(function(group) {
                        return apiutil.respond(res, 207, `Not all of users added (group ${target})`,
                            {
                                info: results,
                                group: apiutil.publishGroup(group)
                            })
                    })
                }
                return GroupModel.getGroup(id).then(function(group) {
                    apiutil.respond(res, 200, `Added (group ${target})`, {group: apiutil.publishGroup(group)})
                })
            })
    }

    GroupModel.getUserGroup(req.user.email, id).then(async function(group) {
        if (!group) {
            // apiutil.respond(res, 404, 'Not Found (group)')
            return false
        }

        if (!apiutil.hasGroupEditPermission(group, req.user)) {
            apiutil.respond(res, 403, 'Forbidden (unauthorized)')
            return false
        }

        if (typeof emails === 'undefined') {
            return UserModel.getUsers().then(function(users) {
                const emails = users.flatMap((user) =>
                    group.users.indexOf(user.email) < 0 ? [user.email] : []
                )
                return _addGroupUsers(emails)
            })
        }
        else {
            return _addGroupUsers(_.difference(_.without(emails.split(','), ''), group.users))
        }
    })
        .catch(function(err) {
            apiutil.internalError(res, `Failed to add group ${target}: `, err.stack)
        })
}

function addGroupUser(req: ApiRequest, res: Response) {
    apiutil.redirectApiWrapper('email', addGroupUsers, req, res)
}

function getGroup(req: ApiRequest, res: Response) {
    const id = req.params.id
    const fields = req.query.fields
    GroupModel.getUserGroup(req.user.email, id).then(function(group) {
        if (!group) {
            apiutil.respond(res, 404, 'Not Found (group)')
            return
        }
        let publishedGroup: Partial<GroupDocument> = apiutil.publishGroup(group)
        if (fields) {
            publishedGroup = _.pick(publishedGroup, fields.split(','))
        }
        apiutil.respond(res, 200, 'Group Information', {group: publishedGroup})
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to get group: ', err.stack)
        })
}

function getGroups(req: ApiRequest, res: Response) {
    const fields = req.query.fields
    const owner = req.query.owner

    let getGenericGroups
    switch (owner) {
    case true:
        getGenericGroups = GroupModel.getOwnerGroups(req.user.email)
        break
    case false:
        getGenericGroups = GroupModel.getOnlyUserGroups(req.user.email)
        break
    default:
        if (req.user.privilege === apiutil.ADMIN) {
            getGenericGroups = GroupModel.getGroups()
            break
        }
        getGenericGroups = GroupModel.getUserGroups(req.user.email)
    }

    getGenericGroups.then(function(groups) {
        return apiutil.respond(res, 200, 'Groups Information', {
            groups: groups?.map(function(group) {
                if (fields) {
                    return _.pick(apiutil.publishGroup(group), fields.split(','))
                }
                return apiutil.publishGroup(group)
            })
        })
    }).catch(err => apiutil.internalError(res, 'Failed to get groups: ', err?.stack || err))
}

async function createGroupFunc(
    res: Response,
    _class: string,
    email: string,
    repetitions: number,
    name: string,
    username: string,
    privilege: string,
    isActive: boolean,
    dates: GroupDocument['dates'],
    start: Date,
    stop: Date,
    duration: number,
    state: string,
    runUrl?: string
) {
    if (!await checkSchedule(res, null, _class, email, repetitions, privilege, start, stop)) {
        return false
    }

    return GroupModel.createUserGroup({
        name: name,
        owner: {
            email: email,
            name: username
        },
        privilege: privilege,
        class: _class,
        repetitions: repetitions,
        isActive: isActive,
        dates: dates,
        duration: duration,
        state: state,
        runUrl
    })
}

function createGroup(req: ApiRequest, res: Response) {
    const _class = typeof req.body.class === 'undefined' ? apiutil.ONCE : req.body.class
    const repetitions = apiutil.isOriginGroup(_class) || typeof req.body.repetitions === 'undefined' ?
        0 :
        req.body.repetitions
    const now = Date.now()
    const start = apiutil.isOriginGroup(_class) ?
        new Date(now) :
        new Date(req.body.startTime || now)
    const stop = apiutil.isOriginGroup(_class) ?
        new Date(now + apiutil.ONE_YEAR) :
        new Date(req.body.stopTime || now + apiutil.ONE_HOUR)
    const email = req.user.email
    const privilege = req.user.privilege
    const username = req.user.name
    let state = req.body.state
    const name = typeof req.body.name === 'undefined' ?
        'New_' + compactId() :
        req.body.name
    state =
        apiutil.isOriginGroup(_class) || typeof state === 'undefined' ?
            apiutil.READY :
            state
    const isActive = state === apiutil.READY && apiutil.isOriginGroup(_class)
    const duration = 0
    const dates = apiutil.computeGroupDates({start: start, stop: stop}, _class, repetitions)
    createGroupFunc(res, _class, email, repetitions, name, username, privilege, isActive, dates, start, stop, duration, state).then(function(group) {
        if (group) {
            apiutil.respond(res, 201, 'Created', {group: apiutil.publishGroup(group)})
        }
        else {
            apiutil.respond(res, 403, 'Forbidden (groups number quota is reached)')
        }
    }).catch(function(err) {
        apiutil.internalError(res, 'Failed to create group: ', err.stack)
    })
}

function deleteGroups(req: ApiRequest, res: Response) {
    const ids = req.body?.ids
    const target = req.query?.redirected ? 'groups' : 'group'

    function removeGroup(id: string) {
        function unsetDevices(serials: string[]) {
            return Promise.all(serials.map(function(serial: string) {
                let unsetReq = deriveRequest(req, {
                    isInternal: true,
                    serial: serial,
                    user: req.user,
                    params: {email: req.user.email},
                    options: req.options
                })
                usersapi.deleteUserDeviceBySerial(unsetReq, res)
                usersapi.remoteDisconnectUserDevice(unsetReq, res)
            }))
        }

        return GroupModel.getUserGroup(req.user.email, id).then(function(group) {
            if (!group) {
                return 'not found'
            }

            if (!apiutil.hasGroupEditPermission(group, req.user, false)) {
                return 'forbidden'
            }

            if (group.privilege === apiutil.ROOT) {
                return 'forbidden'
            }

            if (group.class === apiutil.BOOKABLE) {
                return group.devices.reduce((promise, serial: string) => {
                    return promise.then(() => {
                        return AllModel.isDeviceBooked(serial)
                            .then(async function(isBooked) {
                                if (isBooked) {
                                    throw 'booked'
                                }
                            })
                    })
                }, Promise.resolve())
                    .then(function() {
                        return unsetDevices(group.devices).then(() => GroupModel.deleteUserGroup(id))
                    })
                    .catch(function(err) {
                        if (err !== 'booked') {
                            throw err
                        }
                        return 'forbidden'
                    })
            }

            return unsetDevices(group.devices).then(() => GroupModel.deleteUserGroup(id))
        })
    }

    function removeGroups(ids: string[]) {
        let results: unknown[] = []

        return ids.reduce((promise, id: string) => {
            return promise.then(() => {
                return removeGroup(id).then(function(result) {
                    log.info('Remove group result: ' + result)
                    results.push(result)
                })
            })
        }, Promise.resolve())
            .then(function() {
                if (!results.length) {
                    return apiutil.respond(res, 304, `Unchanged (${target})`)
                }
                if (results.includes('not found')) { // if everything is "not found"
                    return apiutil.respond(res, 404, `Not Found (${target})`)
                }
                if (results.includes('forbidden')) { // if everything is forbidden
                    return apiutil.respond(res, 403, `Forbidden (${target})`)
                }
                return apiutil.respond(res, 200, `Deleted (${target})`)
            })
            .catch(function(err: unknown) {
                if (err !== 'busy') {
                    throw err
                }
            })
    }

    return (
        ids?.length ? removeGroups(_.without(ids.split(','), '')) : GroupModel.getOwnerGroups(req.user.email).then((groups) => {
            const ids = groups?.flatMap((group) =>
                group.privilege !== apiutil.ROOT ? [group.id] : []
            )
            return removeGroups(ids)
        })
    ).catch((err: Error) => {
        apiutil.internalError(res, `Failed to delete ${target}: `, err.stack)
    })
}

function deleteGroup(req: ApiRequest, res: Response) {
    apiutil.redirectApiWrapper('id', deleteGroups, req, res)
}

function updateGroup(req: ApiRequest, res: Response) {
    const id = req.params.id
    const isInternal = req.isInternal

    function updateUserGroup(group: WithId<GroupDocument>, data: { name?: string; state?: string; class?: string; isActive?: boolean; repetitions?: number; dates?: GroupDocument['dates']; duration: number }) {
        return GroupModel.updateUserGroup(group, data)
            .then(function(group) {
                if (group && typeof group !== 'boolean') {
                    if (isInternal) {
                        return DeviceModel.loadDevicesBySerials(group.devices)
                            .then(devices => apiutil.respond(res, 200, 'Updated (group)', {group: {id: group.id, devices: devices}}))
                    }
                    else {
                        apiutil.respond(res, 200, 'Updated (group)', {group: apiutil.publishGroup(group)})
                    }
                }
                else {
                    apiutil.respond(res, 403, 'Forbidden (groups duration quota is reached)')
                }
            })
    }

    GroupModel.getUserGroup(req.user.email, id).then(async function(group) {
        if (!group) {
            apiutil.respond(res, 404, 'Not Found (group)')
            return false
        }

        if (!apiutil.hasGroupEditPermission(group, req.user)) {
            apiutil.respond(res, 403, 'Forbidden (unauthorized admin/owner/moderator)')
            return false
        }

        const _class = req.body.class ? req.body.class : group.class
        const name = typeof req.body.name === 'undefined' ? group.name : req.body.name
        const repetitions = typeof req.body.repetitions === 'undefined' ?
            group.repetitions :
            req.body.repetitions
        const start = new Date(req.body.startTime || group.dates[0].start)
        const stop = new Date(req.body.stopTime || group.dates[0].stop)
        let state: string, isActive: boolean

        if (group.state !== apiutil.PENDING) {
            // only name can be updated
            state = typeof req.body.state === 'undefined' ? group.state : req.body.state

            if (start.toISOString() !== group.dates[0].start.toISOString() ||
                stop.toISOString() !== group.dates[0].stop.toISOString() ||
                state !== group.state ||
                _class !== group.class ||
                repetitions !== group.repetitions) {
                return apiutil.respond(res, 403, 'Forbidden (only name can be updated)')
            }

            if (name === group.name) {
                return apiutil.respond(res, 200, 'Unchanged (group)', {group: {}})
            }

            return GroupModel.updateGroupName(group.id, name)
                .then(function(updatedGroup) {
                    if (updatedGroup) {
                        apiutil.respond(res, 200, 'Updated (group)', {group: apiutil.publishGroup(updatedGroup)})
                    }
                    else {
                        throw new Error(`Group not found: ${group.id}`)
                    }
                })
        }
        if (apiutil.isOriginGroup(_class)) {
            state = apiutil.READY
            isActive = true
        }
        else {
            state = typeof req.body.state === 'undefined' ? apiutil.PENDING : req.body.state
            isActive = false
        }
        return checkSchedule(res, group, _class, group.owner.email, repetitions, group.privilege, start, stop)
            .then(async function(checkingSuccessed) {
                if (checkingSuccessed !== true) {
                    return checkingSuccessed
                }

                if (
                    name === group.name &&
                    start.toISOString() === group.dates[0].start.toISOString() &&
                    stop.toISOString() === group.dates[0].stop.toISOString() &&
                    state === group.state &&
                    _class === group.class &&
                    repetitions === group.repetitions
                ) {
                    if (isInternal) {
                        return DeviceModel.loadDevicesBySerials(group.devices)
                            .then(devices => apiutil.respond(res, 200, 'Unchanged (group)', {group: {id: group.id, devices: devices}}))
                    }
                }
                const duration = apiutil.isOriginGroup(_class) ?

                    0 : group.devices.length * (stop.getTime() - start.getTime()) * (repetitions + 1)
                const dates = apiutil.computeGroupDates({start: start, stop: stop}, _class, repetitions)

                if (
                    start < group.dates[0].start ||
                    stop > group.dates[0].stop ||
                    repetitions > group.repetitions ||
                    _class !== group.class
                ) {
                    return checkConflicts(id, group.devices, dates)
                        .then(async function(conflicts) {
                            if (!conflicts.length) {
                                return updateUserGroup(group, {
                                    name: name,
                                    state: state,
                                    class: _class,
                                    isActive: isActive,
                                    repetitions: repetitions,
                                    dates: dates,
                                    duration: duration
                                })
                            }
                            return apiutil.respond(res, 409, 'Conflicts Information', {conflicts: conflicts})
                        })
                }
                return updateUserGroup(group, {
                    name: name,
                    state: state,
                    class: _class,
                    isActive: isActive,
                    repetitions: repetitions,
                    dates: dates,
                    duration: duration
                })
            })
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to update group: %s', err, err.stack)
        })
}

function getGroupDevices(req: ApiRequest, res: Response) {
    const id = req.params.id
    const bookable = req.query.bookable
    GroupModel.getUserGroup(req.user.email, id).then(function(group) {
        if (!group) {
            apiutil.respond(res, 404, 'Not Found (group)')
            return
        }
        if (bookable) {
            if (apiutil.isOriginGroup(group.class)) {
                apiutil.respond(res, 400, 'Bad Request (group is not transient)')
                return
            }
            if (req.user.privilege === apiutil.ADMIN && req.user.email !== group.owner.email) {
                groupApiWrapper(group.owner.email, getGroupDevices, req, res)
                return
            }
            return AllModel.loadBookableDevices(req.user.groups.subscribed).then(function(devices) {
                return Promise.all(devices.map(function(device) {
                    return device.serial
                }))
                    .then(function(serials: string[]) {
                        return checkConflicts(group.id, serials, group.dates)
                            .then(function(conflicts) {
                                let bookableSerials = serials
                                conflicts.forEach(function(conflict) {
                                    bookableSerials = _.difference(bookableSerials, conflict.devices)
                                })
                                return bookableSerials
                            })
                    })
                    .then(function(bookableSerials) {
                        const deviceList: ReturnType<typeof apiutil.filterDevice>[] = []
                        devices.forEach(function(device) {
                            if (bookableSerials.indexOf(device.serial) > -1) {
                                deviceList.push(apiutil.filterDevice(req, device))
                            }
                        })
                        apiutil.respond(res, 200, 'Devices Information', {devices: deviceList})
                    })
            })
        }
        else {
            DeviceModel.loadDevicesBySerials(group.devices)
                .then(function(devices) {
                    const publishedDevices = devices.map(device => apiutil.filterDevice(req, device))
                    apiutil.respond(res, 200, 'Devices Information', {devices: publishedDevices})
                })
                .catch(function(err) {
                    apiutil.internalError(res, 'Failed to get group devices: ', err.stack)
                })
        }
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to get group devices: ', err.stack)
        })
}

function addGroupModerator(req: ApiRequest, res: Response) {
    const id = req.params.id
    const email = req.params.email

    GroupModel.getUserGroup(req.user.email, id).then(function(group) {
        if (!group) {
            apiutil.respond(res, 404, 'Not Found (group)')
            return
        }

        if (!apiutil.hasGroupEditPermission(group, req.user)) {
            apiutil.respond(res, 403, 'Forbidden (unauthorized admin/owner/moderator)')
            return
        }

        return GroupModel.addGroupModerator(id, email)
            .then(function(stats) {
                if (stats.modifiedCount === 0) {
                    apiutil.respond(res, 200, 'Unchanged (moderator)', {group: {}})
                    return
                }

                return GroupModel.getGroup(id).then(function(group) {
                    apiutil.respond(res, 200, 'Added (moderator)', {
                        group: apiutil.publishGroup(group)
                    })
                })
            })
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to add moderator: ', err.stack)
        })
}

function removeGroupModerator(req: ApiRequest, res: Response) {
    const id = req.params.id
    const email = req.params.email

    GroupModel.getUserGroup(req.user.email, id).then(function(group) {
        if (!group) {
            apiutil.respond(res, 404, 'Not Found (group)')
            return
        }

        if (!apiutil.hasGroupEditPermission(group, req.user)) {
            apiutil.respond(res, 403, 'Forbidden (unauthorized admin/owner/moderator)')
            return
        }

        return GroupModel.removeGroupModerator(id, email)
            .then(function(stats) {
                if (stats.modifiedCount === 0) {
                    apiutil.respond(res, 200, 'Unchanged (moderator)', {group: {}})
                    return
                }

                return GroupModel.getGroup(id).then(function(group) {
                    apiutil.respond(res, 200, 'Removed (moderator)', {
                        group: apiutil.publishGroup(group)
                    })
                })
            })
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to remove moderator: ', err.stack)
        })
}

export { addGroupDevice,addGroupDevices,addGroupModerator,addGroupUser,addGroupUsers,createGroup,createGroupFunc,deleteGroup,deleteGroups,getGroup,getGroupDevice,getGroupDevices,getGroups,getGroupUser,getGroupUsers,removeGroupDevice,removeGroupDevices,removeGroupModerator,removeGroupUser,removeGroupUsers,updateGroup }
export default {
    createGroup: createGroup,
    createGroupFunc: createGroupFunc,
    updateGroup: updateGroup,
    deleteGroup: deleteGroup,
    deleteGroups: deleteGroups,
    getGroup: getGroup,
    getGroups: getGroups,
    getGroupUser: getGroupUser,
    getGroupUsers: getGroupUsers,
    addGroupUser: addGroupUser,
    addGroupUsers: addGroupUsers,
    removeGroupUser: removeGroupUser,
    removeGroupUsers: removeGroupUsers,
    getGroupDevice: getGroupDevice,
    getGroupDevices: getGroupDevices,
    addGroupDevice: addGroupDevice,
    addGroupDevices: addGroupDevices,
    removeGroupDevice: removeGroupDevice,
    removeGroupDevices: removeGroupDevices,
    addGroupModerator: addGroupModerator,
    removeGroupModerator: removeGroupModerator
}
