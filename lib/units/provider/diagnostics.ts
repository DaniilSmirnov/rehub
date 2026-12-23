export const PROVIDER_CONTROL_SERIAL = '__rehub_provider_control__'

export class DeviceDiagnostics {
    private entries = new Map<string, {serial: string, reason: string | null, status: string,
        nextRetryAt: number | null, externallyManaged: boolean, history: {at: number, status: string, detail: string}[]}>()

    record(serial: string, status: string, detail: string, reason?: string, nextRetryAt: number | null = null, externallyManaged = false) {
        let entry = this.entries.get(serial)
        if (!entry) {
            // Bound retained history, including devices that have disappeared from ADB.
            if (this.entries.size >= 1000) {this.entries.delete(this.entries.keys().next().value!)}
            entry = {serial, reason: null, status, nextRetryAt, externallyManaged, history: []}
            this.entries.set(serial, entry)
        }
        entry.externallyManaged ||= externallyManaged
        entry.status = status
        if (reason) {entry.reason = reason}
        entry.nextRetryAt = nextRetryAt
        entry.history.push({at: Date.now(), status, detail})
        if (entry.history.length > 50) {entry.history.shift()}
    }

    get(serial: string) {return this.entries.get(serial)}
}
