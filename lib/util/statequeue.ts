class StateQueue<T = number> {
    private queue: T[]

    constructor() {
        this.queue = []
    }
    next(): T | undefined {
        return this.queue.shift()
    }
    empty(): boolean {
        return this.queue.length === 0
    }
    push(state: T): void {
        let found = false
        // Not super efficient, but this shouldn't be running all the time anyway.
        for (let i = 0, l = this.queue.length; i < l; ++i) {
            if (this.queue[i] === state) {
                this.queue.splice(i + 1)
                found = true
                break
            }
        }
        if (!found) {
            this.queue.push(state)
        }
    }
}


export default StateQueue
