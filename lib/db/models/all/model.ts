import type {Quarantine} from '../../../util/device-health.js'
import type { Collection } from 'mongodb'
import { NamedError } from '../../../util/named-error.js'
import type { DeviceDocument,GroupDocument } from '../../documents.js'
import { withSnapshots } from '../../mutation-result.js'
import { withDeviceChanges } from '../../device-changes.js'
import { withTransaction } from '../../transaction.js'

// A device write whose changes are published (device-changes.ts): run in a transaction that
// compares the devices before and after it
const tracked = <A extends unknown[], R>(write: (...args: A) => Promise<R>, serialsOf: (args: A) => string | readonly string[] | null | undefined) =>
    (...args: A): Promise<R> => withDeviceChanges(serialsOf(args), () => write(...args))

/* *
 * Copyright 2025 contains code contributed by V Kontakte LLC - Licensed under the Apache license 2.0
 * */

import { v4 as uuidv4 } from 'uuid'
import * as apiutil from '../../../util/apiutil.js'
import logger from '../../../util/logger.js'
import { OWNER_CLAIM_TIMEOUT } from '../../../util/owner-claim.js'
import db from '../../index.js'
import DeviceModel from '../device/index.js'
import GroupModel from '../group/index.js'
import { getGroup,getRootGroup } from '../group/model.js'
import UserModel from '../user/index.js'

const log = logger.createLogger('dbapi')

const DEFAULT_IOS_DEVICE_ARGS = {
    DENSITY: 2,
    FPS: 60,
    ID: 0,
    ROTATION: 0,
    SECURE: true,
    SIZE: 4.971253395080566,
    XDPI: 294.9670104980469,
    YDPI: 295.56298828125
}

// dbapi.DuplicateSecondaryIndexError = function DuplicateSecondaryIndexError() {
export class DuplicateSecondaryIndexError extends NamedError {
    declare name: string


    constructor() {
        super()
    }

}


/**
 * @deprecated Do not use locks in database.
 */
export const unlockBookingObjects = function() {
    return Promise.all([
        db.users.updateMany(
            {},
            {
                $set: {'groups.lock': false}
            }
        ),
        db.devices.updateMany(
            {},
            {
                $set: {'group.lock': false}
            }
        ),
        db.groups.updateMany(
            {},
            {
                $set: {
                    'lock.user': false,
                    'lock.admin': false
                }
            }
        )
    ])
}

// dbapi.getNow = function() {
export const getNow = function() {
    return new Date()
}


// dbapi.createBootStrap = function(env) {
export const createBootStrap = function(env: { STF_ROOT_GROUP_NAME: string; STF_ADMIN_EMAIL: string; STF_ADMIN_NAME: string }) {
    const now = Date.now()

    function updateUsersForMigration(group: GroupDocument) {
        return UserModel.getUsers().then(function(users) {
            return Promise.all(users.map(async(user) => {
                const data = {
                    privilege: user?.email !== group?.owner.email ? apiutil.USER : apiutil.ADMIN,
                    'groups.subscribed': [],
                    'groups.lock': false,
                    'groups.quotas.allocated.number': group?.envUserGroupsNumber,
                    'groups.quotas.allocated.duration': group?.envUserGroupsDuration,
                    'groups.quotas.consumed.duration': 0,
                    'groups.quotas.consumed.number': 0,
                    'groups.quotas.defaultGroupsNumber': user?.email !== group?.owner.email ? 0 : group?.envUserGroupsNumber,
                    'groups.quotas.defaultGroupsDuration': user?.email !== group?.owner.email ? 0 : group?.envUserGroupsDuration,
                    'groups.quotas.defaultGroupsRepetitions': user?.email !== group?.owner.email ? 0 : group?.envUserGroupsRepetitions,
                    'groups.quotas.repetitions': group?.envUserGroupsRepetitions
                }

                await db.users.updateOne(
                    {email: user?.email},
                    {
                        $set: data
                    }
                ).then(stats => {
                    if (stats.modifiedCount > 0) {
                        return GroupModel.addGroupUser(group?.id, user?.email)
                    }
                })
            }))
        })
    }

    function getDevices() {
        return db.devices.find().toArray()
    }

    function updateDevicesForMigration(group: GroupDocument) {
        return getDevices().then(function(devices) {
            return Promise.all(devices.map(device => {
                log.info(`Migrating device ${device.serial}`)
                const data = {
                    'group.id': group?.id,
                    'group.name': group?.name,
                    'group.lifeTime': group.dates[0],
                    'group.owner': group?.owner,
                    'group.origin': group.id,
                    'group.class': group?.class,
                    'group.repetitions': group?.repetitions,
                    'group.originName': group.name,
                    'group.lock': false
                }
                return db.devices.updateOne(
                    {serial: device.serial},
                    {
                        $set: data
                    }

                ).then(async stats => {
                    if (stats.modifiedCount > 0) {
                        return GroupModel.addOriginGroupDevice(group, device.serial)
                    }
                    return stats
                })
            }))
        })
    }

    return GroupModel.createGroup({
        name: env.STF_ROOT_GROUP_NAME || 'Common',
        owner: {
            email: env.STF_ADMIN_EMAIL || apiutil.STF_ADMIN_EMAIL,
            name: env.STF_ADMIN_NAME || 'administrator'
        },
        users: [env.STF_ADMIN_EMAIL || apiutil.STF_ADMIN_EMAIL],
        privilege: apiutil.ROOT,
        class: apiutil.BOOKABLE,
        repetitions: 0,
        duration: 0,
        isActive: true,
        state: apiutil.READY,
        dates: [{
            start: new Date(now),
            stop: new Date(now + apiutil.TEN_YEARS)
        }],
        envUserGroupsNumber: apiutil.MAX_USER_GROUPS_NUMBER,
        envUserGroupsDuration: apiutil.MAX_USER_GROUPS_DURATION,
        envUserGroupsRepetitions: apiutil.MAX_USER_GROUPS_REPETITIONS
    })
        .then(function(group) {
            return UserModel.saveUserAfterLogin({
                name: group?.owner.name,
                email: group?.owner.email,
                ip: '127.0.0.1'
            })
                .then(function() {
                    return updateUsersForMigration(group)
                })
                .then(function() {
                    return updateDevicesForMigration(group)
                })
                .then(function() {
                    return UserModel.reserveUserGroupInstance(group?.owner?.email)
                })
        })
}

export const lockDeviceByCurrent = function(groups: string[], serial: string) {
    function wrappedlockDeviceByCurrent() {
        return db.devices.findOne({serial: serial}).then(oldDoc => {
            return db.devices.updateOne(
                {serial: serial},
                [{
                    $set: {
                        'group.lock': {
                            $cond: [
                                {
                                    // A device without the field is not locked
                                    $and: [
                                        {$ne: ['$group.lock', true]},
                                        {$in: ['$group.id', groups]}
                                    ]
                                },
                                true,
                                '$group.lock'
                            ]
                        }
                    }
                }]
            ).then(updateStats => {
                return db.devices.findOne({serial: serial}).then(newDoc => {
                    return withSnapshots(updateStats, newDoc, oldDoc)
                })
            })
        })
            .then(function(stats) {
                return apiutil.lockDeviceResult(stats, loadDeviceByCurrent, groups, serial)
            })
    }

    return apiutil.setIntervalWrapper(
        wrappedlockDeviceByCurrent
        , 10
        , Math.random() * 500 + 50)
}

// dbapi.lockDeviceByOrigin = function(groups, serial) {
export const lockDeviceByOrigin = function(groups: string[], serial: string) {
    function wrappedlockDeviceByOrigin() {
        return db.devices.findOne({serial: serial}).then(oldDoc => {
            return db.devices.updateOne(
                {serial: serial},
                [{
                    $set: {
                        'group.lock': {
                            $cond: [
                                {
                                    // A device without the field is not locked
                                    $and: [
                                        {$ne: ['$group.lock', true]},
                                        {$in: ['$group.origin', groups]}
                                    ]
                                },
                                true,
                                '$group.lock'
                            ]
                        }
                    }
                }]
            ).then(updateStats => {
                return db.devices.findOne({serial: serial}).then(newDoc => {
                    return withSnapshots(updateStats, newDoc, oldDoc)
                })
            })
        })
            .then(function(stats) {
                return apiutil.lockDeviceResult(stats, loadDeviceByOrigin, groups, serial)
            })
    }

    return apiutil.setIntervalWrapper(
        wrappedlockDeviceByOrigin
        , 10
        , Math.random() * 500 + 50)
}

/**
 * @deprecated Do not use locks in database.
 */
function setLockOnDevice(serial: string, state: unknown) {
    return db.devices.findOne({serial: serial}).then(device => {
        return db.devices.updateOne({
            serial: serial
        }, {
            $set: {'group.lock': device?.group?.lock !== state ? state : device?.group?.lock}
        })
    })
}

/**
 * @deprecated Do not use locks in database.
 */
export const lockDevice = function(serial: string) {
    return setLockOnDevice(serial, true)
}

/**
 * @deprecated Do not use locks in database.
 */
export const lockDevices = function(serials: string[]) {
    return setLockOnDevices(serials, true)
}

// dbapi.unlockDevice = function(serial) {
export const unlockDevice = function(serial: string) {
    return setLockOnDevice(serial, false)
}

// dbapi.unlockDevices = function(serials) {
export const unlockDevices = function(serials: string[]) {
    return setLockOnDevices(serials, false)
}

/**
 * @deprecated Do not use locks in database.
 */
export const setLockOnDevices = function(serials: string[], lock: boolean) {
    return db.devices.updateMany(
        {serial: {$in: serials}}
        , {
            $set: {
                'group.lock': lock
            }
        }
    )
}

// dbapi.lockUser = function(email) {
export const lockUser = function(email: string) {
    function wrappedlockUser() {
        return UserModel.setLockOnUser(email, true)
            .then(function(stats) {
                return apiutil.lockResult(stats)
            })
    }

    return apiutil.setIntervalWrapper(
        wrappedlockUser
        , 10
        , Math.random() * 500 + 50)
}

// dbapi.unlockUser = function(email) {
export const unlockUser = function(email: string) {
    return UserModel.setLockOnUser(email, false)
}

// dbapi.isDeviceBooked = function(serial) {
export const isDeviceBooked = function(serial: string) {
    return GroupModel.getDeviceTransientGroups(serial)
        .then(groups => !!groups?.length)
}

// dbapi.lookupUserByVncAuthResponse = function(response, serial) {
export const lookupUserByVncAuthResponse = function(response: string, serial: string) {
    return db.collection('vncauth').aggregate([
        {
            $match: {
                'responsePerDevice.response': response,
                'responsePerDevice.serial': serial
            }
        },
        {
            $lookup: {
                from: 'users',
                localField: 'userId',
                foreignField: '_id',
                as: 'users'
            }
        },
        {
            $project: {
                email: 1,
                name: 1,
                group: 1
            }
        }
    ]).toArray()
        .then(function(groups) {
            switch (groups.length) {
            case 1:
                return groups[0]
            case 0:
                return null
            default:
                throw new Error('Found multiple users with the same VNC response')
            }
        })
}

// dbapi.saveDeviceLog = function(serial, entry) {
export const saveDeviceLog = function(serial: string, entry: { timestamp: string|number|Date; priority: number; tag: string; pid: number; message: string }) {
    return db.connect().then(() =>
        db.collection('logs').insertOne({
            id: uuidv4(),
            serial: serial,
            timestamp: new Date(entry.timestamp),
            priority: entry.priority,
            tag: entry.tag,
            pid: entry.pid,
            message: entry.message
        })
    )
}

export const saveIosDeviceInitialState = tracked(function(publicIp: string, message: import('../../../wire/wire.js').DeviceIosIntroductionMessage) {
    if (!message.provider) {throw new Error('Missing iOS provider')}

    const data: import('../../documents.js').DeviceDocument = {
        serial: message.serial,
        present: false,
        presenceChangedAt: getNow(),
        provider: message.provider,
        owner: null,
        status: message.status,
        statusChangedAt: getNow(),
        ready: false,
        reverseForwards: [],
        remoteConnect: false,
        remoteConnectUrl: null,
        usage: null,
        display: {
            density: DEFAULT_IOS_DEVICE_ARGS.DENSITY,
            fps: DEFAULT_IOS_DEVICE_ARGS.FPS,
            id: DEFAULT_IOS_DEVICE_ARGS.ID,
            rotation: DEFAULT_IOS_DEVICE_ARGS.ROTATION,
            secure: DEFAULT_IOS_DEVICE_ARGS.SECURE,
            size: DEFAULT_IOS_DEVICE_ARGS.SIZE,
            xdpi: DEFAULT_IOS_DEVICE_ARGS.XDPI,
            ydpi: DEFAULT_IOS_DEVICE_ARGS.YDPI,
            url: message.provider.screenWsUrlPattern
        },
        'group.owner.email': process.env.STF_ADMIN_EMAIL || 'administrator@fakedomain.com',
        'group.owner.name': process.env.STF_ADMIN_NAME || 'administrator',
        manufacturer: 'Apple'
    }

    return db.devices.updateOne({serial: message.serial},
        {
            $set: data
        }
    )

        .then(async stats => {
            if (stats.modifiedCount === 0 && stats.matchedCount === 0) {
                return GroupModel.getRootGroup().then(function(group) {
                    data.serial = message.serial
                    data.createdAt = getNow()
                    data.group = {
                        id: group?.id,
                        name: group?.name,
                        lifeTime: group?.dates[0],
                        owner: group?.owner,
                        origin: group?.id,
                        class: group?.class,
                        repetitions: group?.repetitions,
                        originName: group?.name,
                        lock: false
                    }
                    return db.devices.insertOne(data)
                        .then(() => {
                            return GroupModel.addOriginGroupDevice(group, message.serial)
                        })
                })
            }
            return true
        })
        .then(() => {
            return db.devices.findOne({serial: message.serial})
        })
}, ([, message]) => message.serial)

// dbapi.saveDeviceInitialState = function(serial, device) {
export const saveDeviceInitialState = tracked(function(serial: string, device: Partial<DeviceDocument>) {
    let data: import('../../documents.js').DeviceDocument = {
        serial,
        present: false,
        presenceChangedAt: getNow(),
        provider: device.provider,
        owner: null,
        channel: null,
        status: 1,
        statusChangedAt: getNow(),
        bookedBefore: 0,
        ready: false,
        reverseForwards: [],
        remoteConnect: false,
        remoteConnectUrl: null,
        usage: null,
        logs_enabled: false,
        ...device
    }
    return db.devices.updateOne({serial: serial},
        {
            $set: data
        }
    )

        .then(async stats => {
            if (stats.modifiedCount === 0 && stats.matchedCount === 0) {
                return GroupModel.getRootGroup().then(function(group) {
                    data.serial = serial
                    data.createdAt = getNow()
                    data.group = {
                        id: group?.id,
                        name: group?.name,
                        lifeTime: group?.dates[0],
                        owner: group?.owner,
                        origin: group?.id,
                        class: group?.class,
                        repetitions: group?.repetitions,
                        originName: group?.name,
                        lock: false
                    }
                    return db.devices.insertOne(data)
                        .then(() => {
                            return GroupModel.addOriginGroupDevice(group, serial)
                        })
                })
            }
            return true
        })
        .then(() => {
            return db.devices.findOne({serial: serial})
        })
}, ([serial]) => serial)

// dbapi.setDeviceConnectUrl = function(serial, url) {
export const setDeviceConnectUrl = function(serial: string, url: string) {
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {
                remoteConnectUrl: url,
                remoteConnect: true
            }
        }
    )
}

// dbapi.unsetDeviceConnectUrl = function(serial) {
export const unsetDeviceConnectUrl = function(serial: string) {
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {
                remoteConnectUrl: null,
                remoteConnect: false
            }
        }
    )
}

// dbapi.saveDeviceStatus = function(serial, status) {
export const saveDeviceStatus = function(serial: string, status: number) {
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {
                status: status,
                statusChangedAt: getNow()
            }
        }
    )
}

// dbapi.enhanceStatusChangedAt = function(serial, timeout) {
export const enhanceStatusChangedAt = function(serial: string, timeout: number | string | null) {
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {
                statusChangedAt: getNow(),
                bookedBefore: timeout
            }
        }
    )
}

// dbapi.setDeviceOwner = function(serial, owner) {
export const setDeviceOwner = function(serial: string, owner: import('../../../wire/wire.js').OwnerMessage | null) {
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {owner: owner}
        }
    )
}

// dbapi.setDevicePlace = function(serial, place) {
export const setDevicePlace = function(serial: string, place: string) {
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {place: place}
        }
    )
}

// dbapi.setDeviceStorageId = function(serial, storageId) {
export const setDeviceStorageId = function(serial: string, storageId: string) {
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {storageId: storageId}
        }
    )
}


// dbapi.unsetDeviceOwner = function(serial) {
export const unsetDeviceOwner = function(serial: string) {
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {owner: null}
        }
    )
}

// dbapi.setDevicePresent = function(serial) {
export const setDevicePresent = function(serial: string, presenceChangedAt: string|number|Date) {
    const timestamp = presenceChangedAt ? new Date(presenceChangedAt) : getNow()
    const filter = presenceChangedAt ?
        {serial, $or: [{presenceChangedAt: {$lte: timestamp}}, {presenceChangedAt: {$exists: false}}]} :
        {serial}

    return db.devices.updateOne(
        filter,
        {
            $set: {
                present: true,
                presenceChangedAt: timestamp
            }
        }
    )
}

// dbapi.setDeviceAbsent = function(serial) {
export const setDeviceAbsent = function(serial: string, presenceChangedAt?: number) {
    const timestamp = presenceChangedAt ? new Date(presenceChangedAt) : getNow()
    const filter = presenceChangedAt ?
        {serial, $or: [{presenceChangedAt: {$lte: timestamp}}, {presenceChangedAt: {$exists: false}}]} :
        {serial}

    return db.devices.updateOne(
        filter,
        {
            $set: {
                owner: null,
                usage: null,
                logs_enabled: false,
                present: false,
                presenceChangedAt: timestamp
            }
        }
    )
}

// dbapi.setDeviceUsage = function(serial, usage) {
export const setDeviceState = function(serial: string, {usage, owner, timeout}: {usage?: string | null; owner?: import('../../../wire/wire.js').OwnerMessage | null; timeout?: number}) {
    const usageSet = typeof usage === 'undefined' ? {} : {
        usage, usageChangedAt: getNow(),
        ... !usage && {logs_enabled: false}
    }

    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {
                owner,
                // Taking a device supersedes any claim on it, so a reboot that never happened
                // cannot hand it back to an earlier user later
                ...owner && {restoreOwner: null},
                ...usageSet,
                ... typeof timeout === 'number' && {
                    statusChangedAt: getNow(),
                    bookedBefore: timeout
                },
            }
        }
    )
}

// dbapi.setDeviceAirplaneMode = function(serial, enabled) {
export const setDeviceAirplaneMode = function(serial: string, enabled: boolean) {
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {
                airplaneMode: enabled
            }
        }
    )
}

// dbapi.setDeviceBattery = function(serial, battery) {
export const setDeviceBattery = function(serial: string, battery: import('../../../wire/wire.js').BatteryEvent) {
    const batteryData = {
        status: battery.status,
        health: battery.health,
        source: battery.source,
        level: battery.level,
        scale: battery.scale,
        temp: battery.temp,
        voltage: battery.voltage
    }
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {battery: batteryData}
        }
    )
}

export const getDeviceQuarantine = async function(serial: string): Promise<Quarantine | null> {
    const device = await db.devices.findOne({serial}, {projection: {_id: 0, quarantine: 1}})
    return device?.quarantine ?? null
}

/** null takes the device out of quarantine. */
export const setDeviceQuarantine = function(serial: string, quarantine: Quarantine | null) {
    return db.devices.updateOne({serial}, {$set: {quarantine}})
}

/** Sets an automatic quarantine unless the device is already in one. */
export const quarantineDevice = async function(serial: string, quarantine: Quarantine): Promise<boolean> {
    const result = await db.devices.updateOne({serial, quarantine: {$eq: null}}, {$set: {quarantine}})
    return result.modifiedCount > 0
}

/** Lifts an automatic quarantine; one set by hand stays. */
export const releaseAutoQuarantine = async function(serial: string): Promise<boolean> {
    const result = await db.devices.updateOne({serial, 'quarantine.manual': false}, {$set: {quarantine: null}})
    return result.modifiedCount > 0
}

// dbapi.setDeviceBrowser = function(serial, browser) {
export const setDeviceBrowser = function(serial: string, browser: Omit<import('../../../wire/wire.js').DeviceBrowserMessage, 'serial'>) {
    const browserData = {
        selected: browser.selected,
        apps: browser.apps
    }

    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {browser: browserData}
        }
    )
}

// dbapi.setDeviceServicesAvailability = function(serial, service) {
export const setDeviceServicesAvailability = function(serial: string, service: { hasHMS: boolean; hasGMS: boolean }) {
    const serviceData = {
        hasHMS: service.hasHMS,
        hasGMS: service.hasGMS
    }
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {service: serviceData}
        }
    )
}

// dbapi.setDeviceConnectivity = function(serial, connectivity) {
export const setDeviceConnectivity = tracked(function(serial: string, connectivity: import('../../../wire/wire.js').ConnectivityEvent) {
    const networkData = {
        connected: connectivity.connected,
        type: connectivity.type,
        subtype: connectivity.subtype,
        failover: !!connectivity.failover,
        roaming: !!connectivity.roaming
    }
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {network: networkData}
        }
    )
}, ([serial]) => serial)

// dbapi.setDevicePhoneState = function(serial, state) {
export const setDevicePhoneState = function(serial: string, state: import('../../../wire/wire.js').PhoneStateEvent) {
    const networkData = {
        state: state.state,
        manual: state.manual,
        operator: state.operator
    }
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {network: networkData}
        }
    )
}

// dbapi.setDeviceRotation = function(serial, rotation) {
export const setDeviceRotation = function(message: import('../../../wire/wire.js').RotationEvent) {
    const setObj: Record<string, number> = {
        'display.rotation': message.rotation
    }
    if (message.height != null && message.width != null) {
        setObj['display.height'] = message.height
        setObj['display.width'] = message.width
    }
    return db.devices.updateOne(
        {serial: message.serial},
        {
            $set: setObj
        }
    )
}


export const setDeviceCapabilities = function(message: { hasCursor: boolean; hasTouch: boolean; serial: string | string[] }) {
    const setObj = {
        capabilities: {
            hasCursor: message.hasCursor,
            hasTouch: message.hasTouch
        }
    }
    return db.devices.updateOne(
        {serial: message.serial},
        {
            $set: setObj
        }
    )
}

// dbapi.setDeviceNote = function(serial, note) {
export const setDeviceNote = function(serial: string, note: string) {
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {notes: note}
        }
    )
}

// dbapi.setDeviceReverseForwards = function(serial, forwards) {
export const setDeviceReverseForwards = function(serial: string, forwards: import('../../../wire/wire.js').ReverseForward[]) {
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {reverseForwards: forwards}
        }
    )
}

// dbapi.setDeviceReady = function(serial, channel) {
// Resolves with the row it wrote, so the caller can settle a pending owner claim without reading it back
export const setDeviceReady = function(serial: string, channel: string) {
    const data = {
        channel: channel,
        ready: true,
        owner: null,
        present: true,
        reverseForwards: []
    }
    return db.devices.findOneAndUpdate(
        {serial: serial},
        {
            $set: data
        },
        {returnDocument: 'after'}
    )
}

// Snapshots the current owner so the device can be handed back if it returns before the claim
// expires. Writes only while the device is owned: a device that has already left can fire this
// again, by which time the row is unowned and a clear would drop the live claim.
export const reserveDeviceOwner = function(serial: string, now = Date.now()) {
    return db.devices.updateOne(
        {serial: serial, 'owner.email': {$type: 'string'}},
        [{
            $set: {
                restoreOwner: {
                    email: '$owner.email',
                    usage: {$ifNull: ['$usage', null]},
                    timeout: {$ifNull: ['$bookedBefore', null]},
                    expiresAt: now + OWNER_CLAIM_TIMEOUT
                }
            }
        }]
    )
}

export const clearDeviceRestoreOwner = function(serial: string) {
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {restoreOwner: null}
        }
    )
}

// dbapi.saveDeviceIdentity = function(serial, identity) {
// RAM is a string from a device and a number from a generated fake device
export const saveDeviceIdentity = tracked(function(serial: string, identity: Omit<import('../../../wire/wire.js').DeviceIdentityMessage, 'ram'> & {ram?: string | number}) {
    const identityData = {
        platform: identity.platform,
        manufacturer: identity.manufacturer,
        operator: identity.operator,
        model: identity.model,
        version: identity.version,
        abi: identity.abi,
        sdk: identity.sdk,
        display: identity.display,
        phone: identity.phone,
        product: identity.product,
        cpuPlatform: identity.cpuPlatform,
        openGLESVersion: identity.openGLESVersion,
        marketName: identity.marketName,
        macAddress: identity.macAddress,
        ram: identity.ram
    }

    return db.devices.updateOne(
        {serial: serial},
        {
            $set: identityData
        }
    )
}, ([serial]) => serial)

const findWithFields = function(collection: Collection<DeviceDocument>, condition: import('mongodb').Filter<DeviceDocument>, fields?: Record<string, number> | null) {
    return collection.find(condition).project<import("mongodb").WithId<DeviceDocument>>(fields || {}).toArray()
}

const findOneWithFields = function(collection: Collection<DeviceDocument>, condition: import('mongodb').Filter<DeviceDocument>) {
    return collection.findOne(condition)
}

function findDevice(condition: import('mongodb').Filter<DeviceDocument> & {serial: string}, fields?: Record<string, number> | null): Promise<import('mongodb').WithId<DeviceDocument> | null>
function findDevice(condition: import('mongodb').Filter<DeviceDocument>, fields?: Record<string, number> | null): Promise<import('mongodb').WithId<DeviceDocument>[]>
function findDevice(condition: import('mongodb').Filter<DeviceDocument>, fields?: Record<string, number> | null) {
    if ('serial' in condition) {return findOneWithFields(db.devices, condition)}
    return findWithFields(db.devices, condition, fields)
}

// dbapi.loadDevices = function(groups) {
/** ANDs the optional filter of a device list request into the condition of a loader. */
const withFilter = (condition: import('mongodb').Filter<DeviceDocument>, filter?: import('mongodb').Filter<DeviceDocument> | null) =>
    filter && Object.keys(filter).length ? {$and: [condition, filter]} : condition

export const loadDevices = function(groups?: string[], fields?: Record<string, number> | null, filter?: import('mongodb').Filter<DeviceDocument> | null) {
    if (groups && groups.length > 0) {
        return findDevice(withFilter({'group.id': {$in: groups}}, filter), fields)
    }
    else {
        return findDevice(withFilter({}, filter), fields)
    }
}

// dbapi.loadDevicesByOrigin = function(groups) {
export const loadDevicesByOrigin = function(groups: string[], fields?: Record<string, number> | null, filter?: import('mongodb').Filter<DeviceDocument> | null) {
    return findDevice(withFilter({'group.origin': {$in: groups}}, filter), fields)
}

// dbapi.loadBookableDevices = function(groups) {
export const loadBookableDevices = function(groups: string[], fields?: Record<string, number> | null, filter?: import('mongodb').Filter<DeviceDocument> | null) {
    return findDevice(withFilter({
        $and: [
            {'group.origin': {$in: groups}},
            {present: {$eq: true}},
            {ready: {$eq: true}},
            {owner: {$eq: null}}
        ]
    }, filter), fields)
}

/** The $match of free bookable devices in the given origin groups that pass the filters. */
export const bookableDevicesMatch = function(groups: string[], filters?: Record<string, unknown> | null) {
    const filterOptions: Record<string, unknown>[] = []

    // Process dynamic filters
    if (filters && typeof filters === 'object') {
        Object.entries(filters).forEach(([field, condition]) => {
            if (condition !== null && condition !== undefined) {
                // Support both simple values and MongoDB operators
                if (typeof condition === 'object' && !Array.isArray(condition)) {
                    // Handle MongoDB operators like {$ne: value}, {$not: {$eq: value}}, etc.
                    filterOptions.push({[field]: condition})
                }
                else {
                    // Handle simple equality for backwards compatibility
                    filterOptions.push({[field]: {$eq: condition}})
                }
            }
        })
    }

    return {
        $and: [
            {'group.origin': {$in: groups}},
            {'group.class': {$eq: apiutil.BOOKABLE}},
            {present: {$eq: true}},
            {ready: {$eq: true}},
            {status: {$eq: 3}},
            {owner: {$eq: null}},
            {'group.lock': {$eq: false}},
            // Also matches devices that have never had the field
            {quarantine: {$eq: null}},
            ...filterOptions
        ]
    }
}

export const countBookableDevicesWithFilters = function(groups: string[], filters?: Record<string, unknown> | null) {
    return db.devices.countDocuments(bookableDevicesMatch(groups, filters))
}

export const loadBookableDevicesWithFiltersLock = function(groups: string[], filters: Record<string, unknown> | null | undefined, devicesFunc: (devices: DeviceDocument[]) => unknown, limit: number | null | undefined = null) {
    let serials: string[] = []
    const pipeline: import('mongodb').Document[] = [{$match: bookableDevicesMatch(groups, filters)}]
    if (limit) {

        pipeline.push({$sample: {size: limit}})
    }

    return db.devices.aggregate<DeviceDocument>(pipeline).toArray()
        .then(devices => {
            serials = devices.map(device => device.serial)
            // Returned, so that the caller waits for devicesFunc and sees its errors
            return lockDevices(serials).then(() => {
                return devicesFunc(devices)
            })
                .finally(() => {
                    if (serials.length > 0) {
                        return unlockDevices(serials)
                    }
                })
        })
}

// dbapi.loadStandardDevices = function(groups) {
export const loadStandardDevices = function(groups: string[], fields?: Record<string, number> | null, filter?: import('mongodb').Filter<DeviceDocument> | null) {
    return findDevice(withFilter({
        'group.class': apiutil.STANDARD,
        'group.id': {$in: groups}
    }, filter), fields)
}

// dbapi.loadDevice = function(groups, serial) {
export const loadDevice = function(groups: string[], serial: string) {
    return findDevice({
        serial: serial,
        'group.id': {$in: groups}
    })
}

// dbapi.loadBookableDevice = function(groups, serial) {
export const loadBookableDevice = function(groups: string[], serial: string) {
    return db.devices
        .find(
            {
                serial: serial,
                'group.origin': {$in: groups},
                'group.class': {$ne: apiutil.STANDARD}
            }
        )
        .toArray()
}

// dbapi.loadDeviceByCurrent = function(groups, serial) {
export const loadDeviceByCurrent = function(groups: string[], serial: string) {
    return db.devices
        .find(
            {
                serial: serial,
                'group.id': {$in: groups}
            }
        )
        .toArray()
}

// dbapi.loadDeviceByOrigin = function(groups, serial) {
export const loadDeviceByOrigin = function(groups: string[], serial: string) {
    return db.devices
        .find(
            {
                serial: serial,
                'group.origin': {$in: groups}
            }
        )
        .toArray()
}

// dbapi.saveUserAccessToken = function(email, token) {
export const saveUserAccessToken = function(email: string, token: { id: string; title: string; jwt: string; expiresAt: number | null | undefined }) {
    let tokenId = token.id
    return db.collection('accessTokens').insertOne(
        {
            email: email,
            id: token.id,
            title: token.title,
            jwt: token.jwt,
            // Expiration time in ms, null if it never expires
            expiresAt: token.expiresAt ?? null
        }).then(function(result) {
        if (result.insertedId) {
            return tokenId
        }
        else {
            throw Error('AccessToken have not saved at database. Check MongoDB logs')
        }
    })
}

// dbapi.removeUserAccessTokens = function(email) {
export const removeUserAccessTokens = function(email: string) {
    return db.collection('accessTokens').deleteMany(
        {
            email: email
        }
    )
}

// dbapi.removeUserAccessToken = function(email, title) {
export const removeUserAccessToken = function(email: string, title: string) {
    return db.collection('accessTokens').deleteOne(
        {
            email: email,
            title: title
        }
    )
}

// dbapi.removeAccessToken = function(id) {
export const removeAccessToken = function(id: string) {
    return db.collection('accessTokens').deleteOne({id: id})
}

// dbapi.loadAccessTokens = function(email) {
export const loadAccessTokens = function(email: string) {
    return db.collection('accessTokens').find({email: email}).toArray()
}

// dbapi.loadAccessToken = function(id) {
export const loadAccessTokenById = function(id: string) {
    return db.collection('accessTokens').findOne({id: id})
}

export const loadAccessTokenByJwt = function(jwt: string) {
    return db.collection('accessTokens').findOne({jwt: jwt})
}

export const loadAccessTokenByTitle = function(email: string, title: string) {
    return db.collection('accessTokens').findOne({email: email, title: title})
}

// dbapi.writeStats = function(user, serial, action) {
// {
//   event_type: string,
//   event_details: object,
//   linked_entities: {
//     device_serial: string,
//     user_email: string,
//     group_id: string
//   }
//   timestamp: number
// }
/**
 * @typedef {Object} LinkedEntities
 * @property {string?} deviceSerial - The serial number of the device.
 * @property {string?} userEmail - The email address of the user?.
 * @property {string?} groupId - The identifier for the group?.
 */
/**
 * @param eventType {string}
 * @param eventDetails {Object}
 * @param linkedEntities {LinkedEntities}
 * @param timestamp {number=}
 */
export const sendEvent = function(eventType: string, eventDetails: Record<string, unknown>, linkedEntities: LinkedEntities, timestamp?: number | undefined) {
    return db.collection('statistics').insertOne({
        eventType: eventType,
        eventDetails: eventDetails,
        linkedEntities: linkedEntities,
        timestamp: timestamp
    })
}

// dbapi.isPortExclusive = function(newPort) {
export const isPortExclusive = function(newPort: number) {
    return DeviceModel.getAllocatedAdbPorts().then((ports) => {
        let result = !!ports.find(port => port === newPort)
        return !result
    })
}

// dbapi.getLastAdbPort = function() {
export const getLastAdbPort = function() {
    return DeviceModel.getAllocatedAdbPorts().then((ports) => {
        if (ports.length === 0) {
            return 0
        }
        return Math.max(...ports)
    })
}

// dbapi.initiallySetAdbPort = function(serial) {
export const initiallySetAdbPort = function(serial: string) {
    return getFreeAdbPort()
        .then((port) => port ? setAdbPort(serial, port) : null)
}

// dbapi.setAdbPort = function(serial, port) {
export const setAdbPort = function(serial: string, port: number) {
    return db.devices
        .updateOne({serial: serial}, {$set: {adbPort: port}})
        .then(() => port)
}

// dbapi.getAdbRange = function() {
export const getAdbRange = function() {
    return db.getRange()
}

// dbapi.getFreeAdbPort = function() {
export const getFreeAdbPort = function() {
    const adbRange = getAdbRange().split('-')
    const adbRangeStart = parseInt(adbRange[0], 10)
    const adbRangeEnd = parseInt(adbRange[1], 10)

    return getLastAdbPort().then((lastPort) => {
        if (lastPort === 0) {
            return adbRangeStart
        }
        let freePort = lastPort + 1
        if (freePort > adbRangeEnd || freePort <= adbRangeStart) {
            log.error('Port: ' + freePort + ' out of range [' + adbRangeStart + ':' + adbRangeEnd + ']')
            return null
        }

        return isPortExclusive(freePort).then((result) => {
            if (result) {
                return freePort
            }
            else {
                log.error('Port: ' + freePort + ' not exclusive.')
                return null
            }
        })
    })
}

// dbapi.generateIndexes = function() {
export const generateIndexes = function() {
    return db.devices.createIndex({serial: -1}).then((result) => {
        log.info(`Created indexes with result - ${result}`)
    })
}

// dbapi.setDeviceSocketPorts = function(data, publicIp) {
export const setDeviceSocketPorts = function(data: { serial: string; screenPort: number; connectPort: number }, publicIp: string) {
    return db.devices.updateOne(
        {serial: data.serial},
        {
            $set: {
                'display.url': `ws://${publicIp}:${data.screenPort}/`,
                'display.screenPort': data.screenPort,
                'display.connectPort': data.connectPort
            }
        }
    ).then(() => {
        return DeviceModel.loadDeviceBySerial(data.serial)
    })
}

// dbapi.updateIosDevice = function(message) {
export const updateIosDevice = tracked(function(message: import('../../../wire/wire.js').UpdateIosDevice) {
    return db.devices.updateOne(
        {
            serial: message.id
        },
        {
            $set: {
                id: message.id,
                model: message.name,
                marketName: message.marketName,
                platform: message.platform,
                sdk: message.sdk,
                abi: message.architecture,
                version: message.sdk,
                service: message.service
            }
        }
    )
}, ([message]) => message.id)

// dbapi.setDeviceIosVersion = function(message) {
export const setDeviceIosVersion = tracked(function(message: { sdkVersion: string; id: string }) {
    const data = {
        version: message.sdkVersion
    }
    return db.devices.updateOne(
        {serial: message.id},
        {
            $set: data
        }
    )
}, ([message]) => message.id)

// dbapi.sizeIosDevice = function(serial, height, width, scale, url) {
export const sizeIosDevice = tracked(function(serial: string, height: number, width: number, scale: number, url: string) {
    return db.devices.updateOne(
        {serial: serial},
        {
            $set: {
                'display.scale': scale,
                'display.height': height,
                'display.width': width,
                'display.url': url
            }
        }
    )
}, ([serial]) => serial)

// TODO Check usage. Probably dead code
export const setAbsentDisconnectedDevices = function() {
    return db.devices.updateOne(
        {
            platform: 'iOS'
        },
        {
            $set: {
                present: false,
                ready: false
            }
        }
    )
}

// dbapi.getInstalledApplications = function(message) {
export const getInstalledApplications = function(message: { serial: string }) {
    return DeviceModel.loadDeviceBySerial(message.serial)
}

// dbapi.setDeviceType = function(serial, type) {
export const setDeviceType = function(serial: string, type: string) {
    return db.devices.updateOne(
        {
            serial: serial
        },
        {
            $set: {
                deviceType: type
            }
        }
    )
}

// dbapi.initializeIosDeviceState = function(publicIp, message) {
export const initializeIosDeviceState = tracked(function(publicIp: string, message: import('../../../wire/wire.js').InitializeIosDeviceState) {
    if (!message.ports || !message.options) {throw new Error('Missing iOS initialization options')}

    const data: import('../../documents.js').DeviceDocument = {
        serial: message.serial,
        present: true,
        presenceChangedAt: getNow(),
        owner: null,
        status: message.status,
        statusChangedAt: getNow(),
        ready: true,
        reverseForwards: [],
        remoteConnect: false,
        remoteConnectUrl: null,
        usage: null,
        'group.owner.email': process.env.STF_ADMIN_EMAIL || 'administrator@fakedomain.com',
        'group.owner.name': process.env.STF_ADMIN_NAME || 'administrator',
        screenPort: message.ports.screenPort,
        connectPort: message.ports.connectPort,
        model: message.options.name,
        marketName: message.options.marketName,
        product: message.options.name,
        platform: message.options.platform,
        sdk: message.options.sdk,
        abi: message.options.architecture,
        manufacturer: 'Apple',
        service: message.options.service
    }

    return db.devices.updateOne({serial: message.serial},
        {
            $set: data
        }
    )

        .then(async stats => {
            if (stats.modifiedCount === 0 && stats.matchedCount === 0) {
                return GroupModel.getRootGroup().then(function(group) {
                    data.serial = message.serial
                    data.createdAt = getNow()
                    data.group = {
                        id: group?.id,
                        name: group?.name,
                        lifeTime: group?.dates[0],
                        owner: group?.owner,
                        origin: group?.id,
                        class: group?.class,
                        repetitions: group?.repetitions,
                        originName: group?.name,
                        lock: false
                    }
                    return db.devices.insertOne(data)
                        .then(() => {
                            return GroupModel.addOriginGroupDevice(group, message.serial)
                        })
                })
            }
            return true
        })
        .then(() => {
            return db.devices.findOne({serial: message.serial})
        })
}, ([, message]) => message.serial)

export const updateDeviceGroupName = tracked(async(serial: string, group: GroupDocument) => {
    return db.devices.updateOne(
        {serial: serial}
        , [{
            $set: {
                'group.name': {
                    $cond: [
                        {
                            $eq: [apiutil.isOriginGroup(group?.class), false]
                        },
                        {
                            $cond: [
                                {
                                    $eq: [group?.isActive, true]
                                },
                                group?.name,
                                '$group.name'
                            ]
                        },
                        {
                            $cond: [
                                {
                                    $eq: ['$group.origin', '$group.id']
                                },
                                group?.name,
                                '$group.name'
                            ]
                        }
                    ]
                },
                'group.originName': {
                    $cond: [
                        {
                            $eq: [apiutil.isOriginGroup(group?.class), true]
                        },
                        group?.name,
                        '$group.originName'
                    ]
                }
            }
        }]
    )
}, ([serial]) => serial)

export const updateDevicesCurrentGroupFromOrigin = (serials: string[]) => withTransaction(() => {
    return Promise.all((Array.isArray(serials) ? serials : [serials]).map(async(serial) => {
        const device = await db.devices.findOne({serial: serial})
        const group = (
            await getGroup(device?.group?.origin) ||
            await getRootGroup()
        )

        return updateDeviceCurrentGroup(serial, group)
    }))
})

export const updateDeviceCurrentGroup = tracked(async(serial: string, group: GroupDocument) => {
    return db.devices.updateOne(
        {serial},
        {
            $set: {
                'group.id': group?.id,
                'group.name': group?.name,
                'group.owner': group?.owner,
                'group.lifeTime': group?.dates[0],
                'group.class': group?.class,
                'group.repetitions': group?.repetitions,
                'group.runUrl': group?.runUrl
            }
        }
    )
}, ([serial]) => serial)

export const updateDevicesCurrentGroup = tracked(async(serials: string[], group: GroupDocument) => {
    return db.devices.updateMany(
        {serial: {$in: serials}},
        {
            $set: {
                'group.id': group?.id,
                'group.name': group?.name,
                'group.owner': group?.owner,
                'group.lifeTime': group?.dates[0],
                'group.class': group?.class,
                'group.repetitions': group?.repetitions,
                'group.runUrl': group?.runUrl
            }
        }
    )
}, ([serials]) => serials)

export const updateDevicesOriginGroup = (serial: unknown, group: GroupDocument) => withTransaction(async() => {
    const updateDevice = (deviceSerial: string) => withDeviceChanges(deviceSerial, async() => {
        const device = await db.devices.findOne({serial: deviceSerial})
        if (!device) {
            return false
        }

        const previousOrigin = device.group?.origin
        const isInOriginGroup = device.group?.id === previousOrigin
        const set = {
            'group.origin': group.id,
            'group.originName': group.name
        }

        // Keep a free device visible in its newly assigned origin group. A device
        // in a transient booking must remain in that booking until it is released.
        if (isInOriginGroup) {
            Object.assign(set, {
                'group.id': group.id,
                'group.name': group.name,
                'group.owner': group.owner,
                'group.lifeTime': group.dates[0],
                'group.class': group.class,
                'group.repetitions': group.repetitions,
                'group.runUrl': group.runUrl
            })
        }

        const stats = await db.devices.updateOne(
            {serial: deviceSerial, 'group.origin': previousOrigin, 'group.id': device.group?.id},
            {$set: set}
        )

        return stats.modifiedCount || stats.matchedCount
    })

    const results = await Promise.all((Array.isArray(serial) ? serial : [serial]).map(updateDevice))
    if (results.some(Boolean)) {
        log.info(
            '[updateDevicesOriginGroup] Successfully updated origin group in device [serial: "%s", group: "%s", name: "%s"]',
            serial,
            group.id,
            group.name
        )
        return true
    }

    log.error(
        '[updateDevicesOriginGroup] Device(s) not found [serial: "%s", group: "%s", name: "%s"]',
        serial,
        group.id,
        group.name
    )
    return false
})

export const returnDevicesToRoot = tracked(async(serial: string | string[]) => {
    const root = await getRootGroup()
    const update = {
        $set: {
            'group.id': root?.id,
            'group.name': root?.name,
            'group.owner': root?.owner,
            'group.lifeTime': root?.dates[0],
            'group.class': root?.class,
            'group.repetitions': root?.repetitions,
            'group.runUrl': root?.runUrl,
            'group.origin': root?.id,
            'group.originName': root?.name
        }
    }
    return Array.isArray(serial) ?
        db.devices.updateMany({serial: {$in: serial}}, update) :
        db.devices.updateOne({serial}, update)
}, ([serial]) => serial)

export interface LinkedEntities { deviceSerial?: string | null; userEmail?: string | null; groupId?: string | null }
