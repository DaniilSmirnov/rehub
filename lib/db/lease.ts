import {MongoServerError} from 'mongodb'
import db from './index.js'

// A named lease in the `leases` collection: at most one holder at a time, renewed by the holder,
// taken over by another replica once it has run out. Clocks of the replicas are assumed to agree
// to well within the lease time.
export class Lease {
    private heldUntil = 0

    constructor(readonly name: string, readonly owner: string, readonly ttlMs = 10_000) {}

    get held() {
        return this.heldUntil > Date.now()
    }

    /** Takes or renews the lease; false while another replica holds it. */
    async acquire(): Promise<boolean> {
        const now = Date.now()
        // Renew only past half of the lease, not on every call
        if (this.heldUntil - now > this.ttlMs / 2) {
            return true
        }
        await db.connect()
        try {
            const lease = await db.collection('leases').findOneAndUpdate(
                {_id: this.name, $or: [{owner: this.owner}, {until: {$lte: new Date(now)}}]},
                {$set: {owner: this.owner, until: new Date(now + this.ttlMs)}},
                {upsert: true, returnDocument: 'after'}
            )
            this.heldUntil = lease ? now + this.ttlMs : 0
        }
        catch (err: unknown) {
            this.heldUntil = 0
            // The upsert collides with the lease of the current holder
            if (err instanceof MongoServerError && err.code === 11000) {
                return false
            }
            throw err
        }
        return this.held
    }

    async release() {
        this.heldUntil = 0
        await db.collection('leases').deleteOne({_id: this.name, owner: this.owner})
    }
}
