import {describe, expect, it, vi} from 'vitest'

vi.mock('../../../lib/db/index.js', () => ({default: {}}))

import {computeUsage, type UsageEvent} from '../../../lib/db/usage-stats.js'

const H = 3600 * 1000
const take = (serial: string, email: string, timestamp: number, type = 'device_use'): UsageEvent =>
    ({eventType: type, timestamp, linkedEntities: {deviceSerial: serial, userEmail: email}})
const leave = (serial: string, email: string, timestamp: number): UsageEvent =>
    ({eventType: 'device_leave', timestamp, linkedEntities: {deviceSerial: serial, userEmail: email}})

describe('computeUsage', () => {
    it('sums sessions per device and per user', () => {
        const report = computeUsage([
            take('a', 'u1', 1 * H), leave('a', 'u1', 3 * H),
            take('a', 'u2', 4 * H, 'device_automation'), leave('a', 'u2', 5 * H),
            take('b', 'u1', 2 * H), leave('b', 'u1', 2.5 * H),
        ], 0, 10 * H)

        expect(report.devices).toEqual([
            {serial: 'a', sessions: 2, busyMs: 3 * H, utilization: 0.3, users: 2, lastUsedAt: 5 * H},
            {serial: 'b', sessions: 1, busyMs: 0.5 * H, utilization: 0.05, users: 1, lastUsedAt: 2.5 * H},
        ])
        expect(report.users).toEqual([
            {email: 'u1', sessions: 2, busyMs: 2.5 * H, devices: 2},
            {email: 'u2', sessions: 1, busyMs: 1 * H, devices: 1},
        ])
    })

    it('clips sessions to the period, including one opened before it', () => {
        const report = computeUsage([
            take('a', 'u1', -5 * H),
            leave('a', 'u1', 2 * H),
            take('b', 'u1', 8 * H),
        ], 0, 10 * H)
        const busy = Object.fromEntries(report.devices.map((device) => [device.serial, device.busyMs]))
        expect(busy).toEqual({a: 2 * H, b: 2 * H})
    })

    it('ignores a session that ended before the period', () => {
        const report = computeUsage([take('a', 'u1', -5 * H), leave('a', 'u1', -4 * H)], 0, 10 * H)
        expect(report.devices).toEqual([])
    })

    it('closes the previous session when the device is taken again without a leave', () => {
        const report = computeUsage([take('a', 'u1', 0), take('a', 'u2', 1 * H), leave('a', 'u2', 2 * H)], 0, 10 * H)
        expect(report.devices[0]).toMatchObject({sessions: 2, busyMs: 2 * H, users: 2})
    })

    it('lists devices nobody used with zero sessions', () => {
        const report = computeUsage([take('a', 'u1', 0), leave('a', 'u1', H)], 0, 10 * H, [
            {serial: 'a', model: 'Pixel 8', present: true},
            {serial: 'idle', model: 'Galaxy S10', present: true},
        ])
        expect(report.devices.map((device) => [device.serial, device.sessions, device.model])).toEqual([
            ['a', 1, 'Pixel 8'],
            ['idle', 0, 'Galaxy S10'],
        ])
    })

    it('skips events without a device and custom events', () => {
        const report = computeUsage([
            {eventType: 'device_use', timestamp: 0},
            {eventType: 'custom', timestamp: 0, linkedEntities: {deviceSerial: 'a'}},
        ], 0, 10 * H)
        expect(report.devices).toEqual([])
    })
})
