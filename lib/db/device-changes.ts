import _ from 'lodash'
import {compactId} from '../util/id.js'
import logger from '../util/logger.js'
import timeutil from '../util/timeutil.js'
import wire from '../wire/index.js'
import wireutil from '../wire/util.js'
import type {GroupDocument} from './documents.js'
import db from './index.js'
import GroupModel from './models/group/index.js'
import * as outbox from './outbox.js'
import {withTransaction} from './transaction.js'

// Device writes that change what the apps show of a device (its identity, network, display,
// provider, groups) or which group it sits in run through `withDeviceChanges`. In the same
// transaction it compares the device before and after the write and then does what the
// groups-engine unit used to do from a change stream: broadcast DeviceChange and
// DeviceGroupChange, keep the device lists of origin groups in step and release a device from a
// user who lost access to its group. Writes of other fields (battery, presence, ...) publish
// nothing here, where the change stream broadcast on every one of them.

const log = logger.createLogger('device-changes')

interface WatchedGroup {
    id?: string
    name?: string
    origin?: string
    originName?: string
    lifeTime?: {start: Date; stop: Date}
    owner?: {email: string; name: string}
}

export interface WatchedDevice {
    serial: string
    owner?: {email: string} | null
    provider?: {name: string}
    group?: WatchedGroup
    [field: string]: unknown
}

// The fields of a device the apps are told about, plus owner for releasing control
const projection = {
    _id: 0,
    serial: 1,
    owner: 1,
    model: 1,
    operator: 1,
    manufacturer: 1,
    'group.id': 1,
    'group.name': 1,
    'group.origin': 1,
    'group.originName': 1,
    'group.lifeTime': 1,
    'group.owner': 1,
    'provider.name': 1,
    'network.type': 1,
    'network.subtype': 1,
    'display.height': 1,
    'display.width': 1,
    version: 1,
    sdk: 1,
    abi: 1,
    cpuPlatform: 1,
    openGLESVersion: 1,
    'phone.imei': 1,
    marketName: 1,
} as const

const load = async(serials: string[]) => {
    const devices = await db.devices
        .find({serial: {$in: serials}}, {projection})
        .toArray() as unknown as WatchedDevice[]
    return new Map(devices.map(device => [device.serial, device]))
}

const published = (device: WatchedDevice) => ({
    ..._.omit(_.cloneDeep(device), ['owner']),
    group: _.omit(device.group, ['lifeTime']),
})

const sendDeviceChange = (current: WatchedDevice, previous: WatchedDevice, action: string) =>
    outbox.broadcast(wireutil.envelope(new wire.DeviceChangeMessage(
        published(current), action, previous.group?.origin ?? '', timeutil.now('nano')
    )))

const sendGroupChange = (id: string, group: GroupDocument, device: WatchedDevice) => {
    const window = group.dates[0]
    if (!window) {
        log.warn('Cannot publish group %s without dates', group.id)
        return
    }
    return outbox.broadcast(wireutil.envelope(new wire.DeviceGroupChangeMessage(
        id, new wire.DeviceGroupMessage(group.id, group.name,
            new wire.DeviceGroupOwnerMessage(group.owner.email, group.owner.name),
            new wire.DeviceGroupLifetimeMessage(window.start.getTime(), window.stop.getTime()),
            group.class, group.repetitions, device.group?.originName ?? group.name), device.serial
    )))
}

const time = (date?: Date) => date instanceof Date ? date.getTime() : undefined

/** What one device write entails, given the device before and after it. */
export const publishDeviceChange = async(previous: WatchedDevice | null, current: WatchedDevice | null) => {
    if (!previous && current) {
        await sendDeviceChange(current, current, 'created')
        return
    }

    if (previous && !current) {
        if (!previous.group) {
            return
        }
        await sendDeviceChange(previous, previous, 'deleted')
        const group = await GroupModel.getGroup(previous.group.id)
        if (!group) {
            return
        }
        if (previous.owner) {
            await outbox.ungroup(previous.serial)
        }
        await sendGroupChange(group.id, {...group, id: compactId(), name: 'none'}, previous)
        return
    }

    // Owner alone is not published: a booking change is announced by its own messages
    if (!previous || !current?.group || _.isEqual(_.omit(previous, 'owner'), _.omit(current, 'owner'))) {
        return
    }

    await sendDeviceChange(current, previous, 'updated')
    if (!previous.group) {
        return
    }
    const group = await GroupModel.getGroup(current.group.id)
    if (!group) {
        return
    }

    const changedCurrent = current.group.id !== previous.group.id
    const changedOrigin = current.group.origin !== previous.group.origin
    const changedLifetime = time(current.group.lifeTime?.start) !== time(previous.group.lifeTime?.start)
    if (changedLifetime && !changedCurrent && !changedOrigin) {
        await sendGroupChange(previous.group.id ?? group.id, group, current)
        return
    }
    if (changedCurrent) {
        // Moved to a group its user is not a member of: the user loses the device
        if (current.owner && !group.users.includes(current.owner.email)) {
            await outbox.ungroup(current.serial)
        }
        await sendGroupChange(previous.group.id ?? group.id, group, current)
    }
    if (changedOrigin) {
        const oldOrigin = previous.group.origin && await GroupModel.getGroup(previous.group.origin)
        if (oldOrigin) {
            await GroupModel.removeOriginGroupDevice(oldOrigin, current.serial)
        }
        const newOrigin = current.group.origin && await GroupModel.getGroup(current.group.origin)
        if (newOrigin) {
            await GroupModel.addOriginGroupDevice(newOrigin, current.serial)
        }
        if (!changedCurrent) {
            await sendGroupChange(current.group.id ?? group.id, group, current)
        }
    }
}

/**
 * Runs a write of the given devices in a transaction (or the caller's) and publishes what it
 * changed. The effects run after the write's own snapshot is taken, so writes they make in turn
 * (an origin group taking the device in) publish their own changes once.
 */
export const withDeviceChanges = <T>(serials: string | readonly string[] | null | undefined, write: () => Promise<T>): Promise<T> =>
    withTransaction(async() => {
        const list = [...new Set((Array.isArray(serials) ? serials : [serials]).filter((serial): serial is string => !!serial))]
        if (!list.length) {
            return write()
        }
        const before = await load(list)
        const result = await write()
        const after = await load(list)
        for (const serial of list) {
            await publishDeviceChange(before.get(serial) ?? null, after.get(serial) ?? null)
        }
        return result
    })
