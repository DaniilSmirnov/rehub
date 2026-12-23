import EventEmitter from 'eventemitter3'
interface Viewer {
    onStart(): PromiseLike<unknown>
    onBanner(): PromiseLike<unknown>
    onFrame(frame: Buffer): PromiseLike<unknown>
}
class BroadcastSet extends EventEmitter {
    declare set: Record<string, Viewer>
    declare count: number

    constructor() {
        super()
        this.set = Object.create(null)
        this.count = 0
    }
    insert(id: string, ws: Viewer) {
        if (!(id in this.set)) {
            this.set[id] = ws
            this.count += 1
            this.emit('insert', id)
            if (this.count === 1) {
                this.emit('nonempty')
            }
        }
    }
    remove(id: string) {
        if (id in this.set) {
            delete this.set[id]
            this.count -= 1
            this.emit('remove', id)
            if (this.count === 0) {
                this.emit('empty')
            }
        }
    }
    values() {
        return Object.keys(this.set).map(function(this: BroadcastSet, id) {
            return this.set[id]
        }, this)
    }
    keys() {
        return Object.keys(this.set)
    }
    get(id: string) {
        return this.set[id]
    }
}


export default BroadcastSet

interface BroadcastSet {on: import('../../../../../types/emitter.js').ListenerRegistration<{insert: [string]; remove: [string]; nonempty: []; empty: []}, this>}
