/**
 * Device usage over a period, built from the `statistics` events that the
 * processor writes when a device is taken (`device_use`, `device_automation`, ...)
 * and released (`device_leave`).
 */
import db from './index.js'

export const STATISTICS_COLLECTION = 'statistics'
/** How far back to look for the session that was already open when the period starts. */
const CARRY_OVER_LOOKBACK_MS = 30 * 24 * 3600 * 1000
const HOUR_MS = 3600 * 1000
const DAY_MS = 24 * HOUR_MS
/** Longer periods get no day-by-day series, which would be too long to draw. */
const MAX_DAYS = 400

export interface UsageEvent {
    eventType: string
    timestamp: number
    linkedEntities?: {deviceSerial?: string, userEmail?: string, groupId?: string}
}

export interface DeviceUsage {
    serial: string
    model?: string
    marketName?: string
    manufacturer?: string
    platform?: string
    provider?: string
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

export interface UsageSummary {
    sessions: number
    busyMs: number
    /** Devices in the report, used or not. */
    devices: number
    activeDevices: number
    activeUsers: number
    /** Busy time of all devices divided by the period times the number of devices, from 0 to 1. */
    utilization: number
}

export interface DayUsage {
    /** Start of the day in the requested time zone, Unix time in milliseconds. */
    start: number
    /** Sessions that started on that day. */
    sessions: number
    busyMs: number
    activeDevices: number
}

export interface ModelUsage {
    model: string
    devices: number
    sessions: number
    busyMs: number
    utilization: number
}

export interface UsageReport {
    from: number
    to: number
    devices: DeviceUsage[]
    users: UserUsage[]
    summary: UsageSummary
    /** Day by day, empty for a period longer than MAX_DAYS. */
    daily: DayUsage[]
    /** Busy time by weekday (0 is Monday) and hour of the day, in the requested time zone. */
    hourly: number[][]
    models: ModelUsage[]
}

export interface UsageOptions {
    /** Minutes east of UTC that days and hours are counted in, e.g. 180 for Moscow. */
    tzOffsetMinutes?: number
}

interface DeviceInfo {
    serial: string
    model?: string
    marketName?: string
    manufacturer?: string
    platform?: string
    provider?: {name?: string}
    present?: boolean
}

const isStart = (eventType: string) => eventType.startsWith('device_') && eventType !== 'device_leave'
const isLeave = (eventType: string) => eventType === 'device_leave'

/**
 * Pairs start and leave events per device into sessions and sums them up within
 * [from, to]. `events` may hold events before `from`: the last one of a device
 * tells whether it was already in use when the period starts.
 */
export function computeUsage(
    events: UsageEvent[],
    from: number,
    to: number,
    devices: DeviceInfo[] = [],
    {tzOffsetMinutes = 0}: UsageOptions = {},
): UsageReport {
    const period = Math.max(to - from, 1)
    const offset = tzOffsetMinutes * 60 * 1000
    const localDay = (time: number) => Math.floor((time + offset) / DAY_MS)
    const firstDay = localDay(from)
    const dayCount = to > from ? localDay(to - 1) - firstDay + 1 : 0
    const days = dayCount <= MAX_DAYS
        ? Array.from({length: dayCount}, (_, index) => ({
            start: (firstDay + index) * DAY_MS - offset,
            sessions: 0,
            busyMs: 0,
            deviceSet: new Set<string>(),
        }))
        : []
    const hourly = Array.from({length: 7}, () => new Array<number>(24).fill(0))

    // Splits a session at hour boundaries into the day and weekday-hour buckets
    const spread = (serial: string, start: number, stop: number) => {
        const startDay = days[localDay(start) - firstDay]
        if (startDay) {
            startDay.sessions++
        }
        for (let time = start; time < stop;) {
            const local = time + offset
            const next = Math.min(stop, Math.floor(local / HOUR_MS) * HOUR_MS + HOUR_MS - offset)
            const slice = next - time
            // Day 0 of Unix time was a Thursday
            const weekday = (Math.floor(local / DAY_MS) + 3) % 7
            const hour = Math.floor((local % DAY_MS) / HOUR_MS)
            hourly[(weekday + 7) % 7][(hour + 24) % 24] += slice
            const day = days[localDay(time) - firstDay]
            if (day) {
                day.busyMs += slice
                day.deviceSet.add(serial)
            }
            time = next
        }
    }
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
        spread(serial, start, stop)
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
        entry.manufacturer = info.manufacturer
        entry.platform = info.platform
        entry.provider = info.provider?.name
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

    const busyMs = deviceList.reduce((sum, device) => sum + device.busyMs, 0)
    const summary: UsageSummary = {
        sessions: deviceList.reduce((sum, device) => sum + device.sessions, 0),
        busyMs,
        devices: deviceList.length,
        activeDevices: deviceList.filter((device) => device.sessions > 0).length,
        activeUsers: userList.length,
        utilization: deviceList.length ? Math.min(busyMs / (period * deviceList.length), 1) : 0,
    }

    const byModel = new Map<string, ModelUsage>()
    for (const device of deviceList) {
        const name = device.marketName || device.model || 'Unknown'
        const model = byModel.get(name) ?? {model: name, devices: 0, sessions: 0, busyMs: 0, utilization: 0}
        model.devices++
        model.sessions += device.sessions
        model.busyMs += device.busyMs
        byModel.set(name, model)
    }
    const models = [...byModel.values()].map((model) => ({
        ...model,
        utilization: Math.min(model.busyMs / (period * model.devices), 1),
    }))
    models.sort((a, b) => b.busyMs - a.busyMs || a.model.localeCompare(b.model))

    return {
        from,
        to,
        devices: deviceList,
        users: userList,
        summary,
        daily: days.map(({deviceSet, ...day}) => ({...day, activeDevices: deviceSet.size})),
        hourly,
        models,
    }
}

export async function getUsageReport(from: number, to: number, options: UsageOptions = {}): Promise<UsageReport> {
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
            .find({}, {projection: {
                _id: 0, serial: 1, model: 1, marketName: 1, manufacturer: 1, platform: 1, 'provider.name': 1, present: 1,
            }})
            .toArray(),
    ])
    return computeUsage(
        [...carried, ...inPeriod] as unknown as UsageEvent[],
        from,
        Math.min(to, Date.now()),
        devices as unknown as DeviceInfo[],
        options,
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
