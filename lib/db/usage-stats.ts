/**
 * Device usage over a period, built from the `statistics` events that the
 * processor writes when a device is taken (`device_use`, `device_automation`, ...)
 * and released (`device_leave`).
 */
import db from './index.js'

export const STATISTICS_COLLECTION = 'statistics'
/** How far back to look for the session that was already open when the period starts. */
const CARRY_OVER_LOOKBACK_MS = 30 * 24 * 3600 * 1000

export interface UsageEvent {
    eventType: string
    timestamp: number
    linkedEntities?: {deviceSerial?: string, userEmail?: string, groupId?: string}
}

export interface DeviceUsage {
    serial: string
    model?: string
    marketName?: string
    present?: boolean
    sessions: number
    busyMs: number
    /** busyMs divided by the length of the period, from 0 to 1. */
    utilization: number
    users: number
    lastUsedAt?: number
}

export interface UserUsage {
    email: string
    sessions: number
    busyMs: number
    devices: number
}

export interface UsageReport {
    from: number
    to: number
    devices: DeviceUsage[]
    users: UserUsage[]
}

interface DeviceInfo {
    serial: string
    model?: string
    marketName?: string
    present?: boolean
}

const isStart = (eventType: string) => eventType.startsWith('device_') && eventType !== 'device_leave'
const isLeave = (eventType: string) => eventType === 'device_leave'

/**
 * Pairs start and leave events per device into sessions and sums them up within
 * [from, to]. `events` may hold events before `from`: the last one of a device
 * tells whether it was already in use when the period starts.
 */
export function computeUsage(events: UsageEvent[], from: number, to: number, devices: DeviceInfo[] = []): UsageReport {
    const period = Math.max(to - from, 1)
    const byDevice = new Map<string, DeviceUsage & {userSet: Set<string>}>()
    const byUser = new Map<string, UserUsage & {deviceSet: Set<string>}>()
    const open = new Map<string, {email?: string, start: number}>()

    const deviceEntry = (serial: string) => {
        let entry = byDevice.get(serial)
        if (!entry) {
            entry = {serial, sessions: 0, busyMs: 0, utilization: 0, users: 0, userSet: new Set()}
            byDevice.set(serial, entry)
        }
        return entry
    }

    const close = (serial: string, end: number) => {
        const session = open.get(serial)
        if (!session) {
            return
        }
        open.delete(serial)
        const start = Math.max(session.start, from)
        const stop = Math.min(end, to)
        if (stop <= start) {
            return
        }
        const device = deviceEntry(serial)
        device.sessions++
        device.busyMs += stop - start
        device.lastUsedAt = Math.max(device.lastUsedAt ?? 0, stop)
        if (session.email) {
            device.userSet.add(session.email)
            let user = byUser.get(session.email)
            if (!user) {
                user = {email: session.email, sessions: 0, busyMs: 0, devices: 0, deviceSet: new Set()}
                byUser.set(session.email, user)
            }
            user.sessions++
            user.busyMs += stop - start
            user.deviceSet.add(serial)
        }
    }

    const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp)
    for (const event of sorted) {
        const serial = event.linkedEntities?.deviceSerial
        if (!serial || typeof event.timestamp !== 'number' || event.timestamp > to) {
            continue
        }
        if (isStart(event.eventType)) {
            // A new owner without a leave in between ends the previous session
            close(serial, event.timestamp)
            open.set(serial, {email: event.linkedEntities?.userEmail, start: event.timestamp})
        }
        else if (isLeave(event.eventType)) {
            close(serial, event.timestamp)
        }
    }
    for (const serial of [...open.keys()]) {
        close(serial, to)
    }

    for (const info of devices) {
        const entry = deviceEntry(info.serial)
        entry.model = info.model
        entry.marketName = info.marketName
        entry.present = info.present
    }

    const deviceList = [...byDevice.values()].map(({userSet, ...device}) => ({
        ...device,
        users: userSet.size,
        utilization: Math.min(device.busyMs / period, 1),
    }))
    deviceList.sort((a, b) => b.busyMs - a.busyMs || a.serial.localeCompare(b.serial))

    const userList = [...byUser.values()].map(({deviceSet, ...user}) => ({...user, devices: deviceSet.size}))
    userList.sort((a, b) => b.busyMs - a.busyMs || a.email.localeCompare(b.email))

    return {from, to, devices: deviceList, users: userList}
}

export async function getUsageReport(from: number, to: number): Promise<UsageReport> {
    await db.connect()
    ensureStatisticsIndexes()
    const statistics = db.collection(STATISTICS_COLLECTION)
    const deviceEvent = {eventType: {$regex: '^device_'}}
    const [inPeriod, carried, devices] = await Promise.all([
        statistics.find({...deviceEvent, timestamp: {$gte: from, $lte: to}}, {projection: {_id: 0}})
            .sort({timestamp: 1})
            .toArray(),
        statistics.aggregate([
            {$match: {...deviceEvent, timestamp: {$lt: from, $gte: from - CARRY_OVER_LOOKBACK_MS}}},
            {$sort: {timestamp: -1}},
            {$group: {_id: '$linkedEntities.deviceSerial', event: {$first: '$$ROOT'}}},
            {$replaceRoot: {newRoot: '$event'}},
            {$project: {_id: 0}},
        ]).toArray(),
        db.collection('devices')
            .find({}, {projection: {_id: 0, serial: 1, model: 1, marketName: 1, present: 1}})
            .toArray(),
    ])
    return computeUsage(
        [...carried, ...inPeriod] as unknown as UsageEvent[],
        from,
        Math.min(to, Date.now()),
        devices as unknown as DeviceInfo[]
    )
}

let indexesReady: Promise<unknown> | null = null

function ensureStatisticsIndexes(): void {
    if (!indexesReady) {
        const statistics = db.collection(STATISTICS_COLLECTION)
        indexesReady = Promise.all([
            statistics.createIndex({timestamp: 1}),
            statistics.createIndex({'linkedEntities.deviceSerial': 1, timestamp: -1}),
        ]).catch(() => {
            indexesReady = null
        })
    }
}
