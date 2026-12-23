/**
 * Device health rules: when a device should leave the pool that automatic
 * selection (/autotests, booking by amount) picks from, and when it may come back.
 *
 * A device is put in quarantine automatically on a low battery, a hot battery, or
 * a battery that Android itself reports as failing. It comes back on its own once
 * the reading is well clear of the limit (hysteresis), so that it does not flap.
 * A quarantine set by hand is never lifted automatically.
 */

export interface HealthPolicy {
    /** Percent; 0 turns the rule off. */
    minBattery: number
    /** Degrees Celsius; 0 turns the rule off. */
    maxTemp: number
}

export const DEFAULT_HEALTH_POLICY: HealthPolicy = {minBattery: 10, maxTemp: 50}

/** How far past the limit a reading has to come back before the quarantine is lifted. */
export const BATTERY_RECOVERY_MARGIN = 10
export const TEMP_RECOVERY_MARGIN = 5

const FAILING_HEALTH = new Set(['dead', 'overheat', 'over_voltage', 'unspecified_failure'])

export interface BatteryReading {
    level: number
    scale: number
    temp: number
    health?: string
}

export interface Quarantine {
    reason: string
    since: Date
    /** Set by a person; automatic rules leave it alone. */
    manual: boolean
    by?: string
}

export type HealthDecision =
    | {action: 'quarantine', reason: string}
    | {action: 'release'}
    | null

export const batteryPercent = (battery: BatteryReading): number =>
    battery.scale > 0 ? Math.round(battery.level / battery.scale * 100) : battery.level

/** The reason the battery reading breaks a rule, or null. */
export function batteryProblem(battery: BatteryReading, policy: HealthPolicy): string | null {
    const percent = batteryPercent(battery)
    if (battery.health && FAILING_HEALTH.has(battery.health)) {
        return `battery health: ${battery.health}`
    }
    if (policy.minBattery > 0 && percent < policy.minBattery) {
        return `battery level ${percent}% is below ${policy.minBattery}%`
    }
    if (policy.maxTemp > 0 && battery.temp > policy.maxTemp) {
        return `battery temperature ${battery.temp}°C is above ${policy.maxTemp}°C`
    }
    return null
}

function recovered(battery: BatteryReading, policy: HealthPolicy): boolean {
    if (battery.health && FAILING_HEALTH.has(battery.health)) {
        return false
    }
    if (policy.minBattery > 0 && batteryPercent(battery) < policy.minBattery + BATTERY_RECOVERY_MARGIN) {
        return false
    }
    if (policy.maxTemp > 0 && battery.temp > policy.maxTemp - TEMP_RECOVERY_MARGIN) {
        return false
    }
    return true
}

export function evaluateBattery(
    battery: BatteryReading,
    current: Quarantine | null | undefined,
    policy: HealthPolicy
): HealthDecision {
    if (current?.manual) {
        return null
    }
    if (!current) {
        const reason = batteryProblem(battery, policy)
        return reason ? {action: 'quarantine', reason} : null
    }
    return recovered(battery, policy) ? {action: 'release'} : null
}
