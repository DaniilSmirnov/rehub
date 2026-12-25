import {errorMessage as formatCaughtError} from '../../util/validation.js'
import logger from '../../util/logger.js'
import {
    evaluateBattery,
    type BatteryReading,
    type HealthPolicy,
    type Quarantine,
} from '../../util/device-health.js'

const log = logger.createLogger('processor:health')

export interface HealthStore {
    getDeviceQuarantine(serial: string): Promise<Quarantine | null>
    /** Sets it only if the device is not in quarantine; returns whether it did. */
    quarantineDevice(serial: string, quarantine: Quarantine): Promise<boolean>
    /** Lifts it only if it was set automatically; returns whether it did. */
    releaseAutoQuarantine(serial: string): Promise<boolean>
}

export type HealthAudit = (action: 'device.quarantine' | 'device.unquarantine', serial: string, reason?: string) => void

/**
 * Applies the health rules to battery events, one evaluation at a time per device.
 * The state is read on every event and the writes are conditional, so a
 * quarantine that an administrator set or lifted meanwhile is never overwritten.
 */
export class DeviceHealth {
    private readonly queue = new Map<string, Promise<void>>()

    constructor(
        private readonly policy: HealthPolicy,
        private readonly store: HealthStore,
        private readonly audit: HealthAudit = () => {}
    ) {}

    get enabled(): boolean {
        return this.policy.minBattery > 0 || this.policy.maxTemp > 0
    }

    onBattery(serial: string, battery: BatteryReading): Promise<void> {
        if (!this.enabled) {
            return Promise.resolve()
        }
        const previous = this.queue.get(serial) ?? Promise.resolve()
        const next = previous.then(() => this.evaluate(serial, battery)).catch((err: unknown) => {
            log.warn('Health check of "%s" failed: %s', serial, formatCaughtError(err))
        })
        this.queue.set(serial, next)
        void next.finally(() => {
            if (this.queue.get(serial) === next) {
                this.queue.delete(serial)
            }
        })
        return next
    }

    private async evaluate(serial: string, battery: BatteryReading): Promise<void> {
        const current = await this.store.getDeviceQuarantine(serial)
        const decision = evaluateBattery(battery, current, this.policy)
        if (!decision) {
            return
        }
        if (decision.action === 'quarantine') {
            const quarantine: Quarantine = {reason: decision.reason, since: new Date(), manual: false}
            if (!await this.store.quarantineDevice(serial, quarantine)) {
                return
            }
            log.warn('Quarantined "%s": %s', serial, decision.reason)
            this.audit('device.quarantine', serial, decision.reason)
        }
        else {
            if (!await this.store.releaseAutoQuarantine(serial)) {
                return
            }
            log.info('Released "%s" from quarantine', serial)
            this.audit('device.unquarantine', serial)
        }
    }
}
