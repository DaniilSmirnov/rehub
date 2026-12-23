import {describe, expect, it, vi} from 'vitest'
import {DeviceHealth, type HealthStore} from '../../../../lib/units/processor/health.js'
import type {Quarantine} from '../../../../lib/util/device-health.js'

const battery = (percent: number) => ({level: percent, scale: 100, temp: 30, health: 'good'})

function store(initial: Quarantine | null = null) {
    let current = initial
    const fake: HealthStore & {current: () => Quarantine | null} = {
        current: () => current,
        getDeviceQuarantine: vi.fn(async () => current),
        quarantineDevice: vi.fn(async (_serial: string, quarantine: Quarantine) => {
            if (current) return false
            current = quarantine
            return true
        }),
        releaseAutoQuarantine: vi.fn(async () => {
            if (!current || current.manual) return false
            current = null
            return true
        }),
    }
    return fake
}

describe('DeviceHealth', () => {
    it('quarantines on a low battery and releases after it charges', async () => {
        const db = store()
        const audit = vi.fn()
        const health = new DeviceHealth({minBattery: 10, maxTemp: 50}, db, audit)

        await health.onBattery('s1', battery(5))
        expect(db.current()).toMatchObject({manual: false, reason: 'battery level 5% is below 10%'})
        await health.onBattery('s1', battery(15))
        expect(db.current()).not.toBeNull()
        await health.onBattery('s1', battery(25))
        expect(db.current()).toBeNull()
        expect(audit.mock.calls.map(([action]) => action)).toEqual(['device.quarantine', 'device.unquarantine'])
    })

    it('runs one evaluation at a time per device', async () => {
        const db = store()
        const health = new DeviceHealth({minBattery: 10, maxTemp: 50}, db)
        await Promise.all([health.onBattery('s1', battery(5)), health.onBattery('s1', battery(4))])
        expect(db.quarantineDevice).toHaveBeenCalledTimes(1)
    })

    it('does nothing when every rule is off', async () => {
        const db = store()
        const health = new DeviceHealth({minBattery: 0, maxTemp: 0}, db)
        await health.onBattery('s1', battery(1))
        expect(db.getDeviceQuarantine).not.toHaveBeenCalled()
    })

    it('survives a database error', async () => {
        const db = store()
        vi.mocked(db.getDeviceQuarantine).mockRejectedValueOnce(new Error('down'))
        const health = new DeviceHealth({minBattery: 10, maxTemp: 50}, db)
        await expect(health.onBattery('s1', battery(5))).resolves.toBeUndefined()
        await health.onBattery('s1', battery(5))
        expect(db.current()).not.toBeNull()
    })
})
