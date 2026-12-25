import EventEmitter from 'events'
import type {Duplex} from 'stream'

class RiskyStream extends EventEmitter {
    stream: Duplex
    expectingEnd: boolean = false
    ended: boolean = false
    private endListener: () => void

    constructor(stream: Duplex) {
        super()

        this.endListener = () => {
            this.ended = true
            this.stream.removeListener('end', this.endListener)
            if (!this.expectingEnd) {
                this.emit('unexpectedEnd')
            }
            this.emit('end')
        }

        this.stream = stream.on('end', this.endListener)
    }

    end(): Duplex {
        this.expectEnd()
        return this.stream.end()
    }

    expectEnd(): this {
        this.expectingEnd = true
        return this
    }

    async waitForEnd(): Promise<boolean> {
        const stream = this.stream
        this.expectEnd()

        return new Promise<boolean>((resolve) => {
            if (this.ended || stream.readableEnded) {
                return resolve(true)
            }

            const endListener = () => {
                stream.removeListener('end', endListener)
                resolve(true)
            }

            stream.on('end', endListener)
            // Make sure we actually have a chance to get the 'end' event.
            stream.resume()
        })
    }
}

export default RiskyStream

