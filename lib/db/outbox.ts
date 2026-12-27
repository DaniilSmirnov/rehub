import {compactId} from '../util/id.js'
import logger from '../util/logger.js'
import {errorMessage} from '../util/validation.js'
import type {AppTransport} from '../wire/app-transport.js'
import type {TransactionManager} from '../wire/transmanager.js'
import wireutil from '../wire/util.js'
import {UngroupMessage} from '../wire/wire.js'
import type {OutboxDocument} from './documents.js'
import db from './index.js'
import {Lease} from './lease.js'
import {afterCommit, inTransaction, track} from './transaction.js'

// Transactional outbox. A write queues its side effects (change broadcasts for the apps, the
// Ungroup that takes a device from a user who lost access) in the `outbox` collection, in the
// same transaction: they are sent if and only if the write commits, also when the unit that
// made the write goes away right after. One relay (the holder of the `outbox-relay` lease, an
// api replica) sends them in the order they were queued and removes them.

const log = logger.createLogger('outbox')

const POLL_MS = 250
const BATCH = 200
const UNGROUP_TIMEOUT_MS = 10_000
const UNGROUP_ATTEMPTS = 3
// While an Ungroup runs its entry is held this long: a relay that takes over meanwhile waits
const UNGROUP_HOLD_MS = 30_000

const localRelays = new Set<() => void>()
const kickLocalRelays = () => localRelays.forEach(kick => kick())

const enqueue = (entry: Pick<OutboxDocument, 'kind' | 'payload' | 'serial'>): Promise<void> => {
    const now = new Date()
    const write = (async() => {
        await db.connect()
        await db.collection('outbox').insertOne({...entry, createdAt: now, attempts: 0, nextAttemptAt: now})
    })()
    if (inTransaction()) {
        // The transaction waits for the entry before it commits; the relay is woken after that
        afterCommit(kickLocalRelays)
        return track(write)
    }
    // A write outside a transaction (a single-document update) queues its effect right after itself.
    // Call sites need not await: a failure is logged here
    return write.then(kickLocalRelays, (err: unknown) => {
        log.error('Unable to queue %s: %s', entry.kind, errorMessage(err))
    })
}

/** Queues a wire envelope to broadcast to the apps once the caller's transaction commits. */
export const broadcast = (envelope: Uint8Array): Promise<void> =>
    enqueue({kind: 'broadcast', payload: Buffer.from(envelope)})

/** Queues an Ungroup of the device: whoever controls it loses control. */
export const ungroup = (serial: string): Promise<void> =>
    enqueue({kind: 'ungroup', serial})

const toBytes = (payload: OutboxDocument['payload']): Uint8Array | undefined => {
    if (!payload) {
        return undefined
    }
    return payload instanceof Uint8Array ? payload : payload.buffer
}

export interface OutboxRelay {
    kick(): void
    stop(): Promise<void>
}

export const startOutboxRelay = (
    {transport, txmanager, owner = compactId()}: {transport: AppTransport; txmanager: TransactionManager; owner?: string}
): OutboxRelay => {
    const lease = new Lease('outbox-relay', owner)
    const ungroupsInFlight = new Set<string>()
    let stopped = false
    let running = false
    let again = false
    let timer: NodeJS.Timeout | undefined
    let failures = 0

    const outbox = () => db.collection('outbox')

    const sendBroadcasts = async() => {
        for (;;) {
            const batch = await outbox()
                .find({kind: 'broadcast'}, {sort: {_id: 1}, limit: BATCH})
                .toArray()
            if (!batch.length) {
                return
            }
            for (const entry of batch) {
                const envelope = toBytes(entry.payload)
                if (envelope) {
                    transport.sendBroadcast(envelope)
                }
            }
            await outbox().deleteMany({_id: {$in: batch.map(entry => entry._id)}})
            if (batch.length < BATCH) {
                return
            }
        }
    }

    const runUngroup = async(entry: OutboxDocument & {_id: NonNullable<OutboxDocument['_id']>}, attempts: number) => {
        const key = entry._id.toHexString()
        try {
            const device = entry.serial ? await db.devices.findOne({serial: entry.serial}, {projection: {provider: 1}}) : null
            if (!entry.serial || !device?.provider?.name) {
                log.warn('Cannot release control of %s: no provider', entry.serial)
                await outbox().deleteOne({_id: entry._id})
                return
            }
            await txmanager.runTransaction(device.provider.name, entry.serial, UngroupMessage, {
                requirements: wireutil.toDeviceRequirements({serial: {value: entry.serial, match: 'exact'}})
            }, {timeout: UNGROUP_TIMEOUT_MS})
            await outbox().deleteOne({_id: entry._id})
        }
        catch (err: unknown) {
            if (attempts >= UNGROUP_ATTEMPTS) {
                log.warn('Release control of %s failed %s times, giving up: %s', entry.serial, attempts, errorMessage(err))
                await outbox().deleteOne({_id: entry._id}).catch(() => undefined)
            }
            else {
                log.warn('Release control of %s failed, retrying: %s', entry.serial, errorMessage(err))
                await outbox().updateOne(
                    {_id: entry._id},
                    {$set: {nextAttemptAt: new Date(Date.now() + 2 ** attempts * 1000)}}
                ).catch(() => undefined)
            }
        }
        finally {
            ungroupsInFlight.delete(key)
        }
    }

    // Ungroups wait for a device round trip: they run beside the broadcasts, never in their way
    const startUngroups = async() => {
        const now = new Date()
        const due = await outbox()
            .find({kind: 'ungroup', nextAttemptAt: {$lte: now}}, {sort: {_id: 1}, limit: BATCH})
            .toArray()
        for (const entry of due) {
            const id = entry._id
            if (ungroupsInFlight.has(id.toHexString())) {
                continue
            }
            const claimed = await outbox().findOneAndUpdate(
                {_id: id, nextAttemptAt: entry.nextAttemptAt},
                {$set: {nextAttemptAt: new Date(now.getTime() + UNGROUP_HOLD_MS)}, $inc: {attempts: 1}},
                {returnDocument: 'after'}
            )
            if (!claimed) {
                continue
            }
            ungroupsInFlight.add(id.toHexString())
            void runUngroup({...claimed, _id: id}, claimed.attempts)
        }
    }

    const schedule = (delay: number) => {
        if (stopped) {
            return
        }
        clearTimeout(timer)
        timer = setTimeout(() => void tick(), delay)
    }

    const tick = async() => {
        if (running) {
            again = true
            return
        }
        running = true
        let delay = POLL_MS
        try {
            await db.connect()
            if (await lease.acquire()) {
                do {
                    again = false
                    await sendBroadcasts()
                    await startUngroups()
                } while (again && !stopped)
            }
            if (failures) {
                log.info('Outbox relay recovered')
            }
            failures = 0
        }
        catch (err: unknown) {
            failures++
            delay = Math.min(POLL_MS * 2 ** failures, 30_000)
            // One line per outage step, not one per poll
            if (failures === 1 || delay === 30_000) {
                log.warn('Outbox relay failed (%s), retrying in %sms', errorMessage(err), delay)
            }
        }
        finally {
            running = false
            schedule(again ? 0 : delay)
        }
    }

    const kick = () => {
        if (running) {
            again = true
        }
        else {
            schedule(0)
        }
    }

    localRelays.add(kick)
    schedule(0)

    return {
        kick,
        async stop() {
            stopped = true
            clearTimeout(timer)
            localRelays.delete(kick)
            await lease.release().catch(() => undefined)
        }
    }
}
