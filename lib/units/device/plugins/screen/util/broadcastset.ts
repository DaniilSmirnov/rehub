import EventEmitter from 'eventemitter3'

// The screen clients receiving frames, by connection id; 'nonempty'/'empty' start and stop the producer
export default class BroadcastSet<T = any> extends EventEmitter {
    private set: Record<string, T> = Object.create(null)
    count = 0

    insert(id: string, client: T) {
        if (!(id in this.set)) {
            this.set[id] = client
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
        return Object.keys(this.set).map(id => this.set[id])
    }

    keys() {
        return Object.keys(this.set)
    }

    get(id: string) {
        return this.set[id]
    }
}
