import type {Log} from './logger.js'
import {errorMessage} from './validation.js'

// Counts messages that could not be sent, per destination, and reports them in one line per
// interval. Under load a stalled peer fails every send at once: one warning per message turned
// into a log line per broadcast, which cost more than the routing itself.
export class DropReporter {
    private dropped = new Map<string, {count: number; reason: string}>()
    private timer: NodeJS.Timeout

    constructor(private log: Log, private what: string, intervalMs = 5000) {
        this.timer = setInterval(() => this.flush(), intervalMs)
        this.timer.unref()
    }

    drop(destination: string, err: unknown) {
        const entry = this.dropped.get(destination)
        if (entry) {entry.count++}
        else {this.dropped.set(destination, {count: 1, reason: errorMessage(err)})}
    }

    flush() {
        for (const [destination, {count, reason}] of this.dropped) {
            this.log.warn('%s %s: %s message(s) dropped (%s)', this.what, destination, count, reason)
        }
        this.dropped.clear()
    }

    close() {
        clearInterval(this.timer)
        this.flush()
    }
}
