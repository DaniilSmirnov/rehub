import util from 'util'
class Resource {
    declare src: string | undefined
    declare dest: string
    declare comm: string
    declare mode: number
    declare fallback: string[]

    constructor(options: { src: string | undefined; dest: string[]; comm: string; mode: number }) {
        this.src = options.src
        const dest = options.dest.shift()
        if (!dest) {throw new Error('Resource has no destination')}
        this.dest = dest
        this.comm = options.comm
        this.mode = options.mode
        this.fallback = options.dest
    }
    shift() {
        if (this.fallback.length === 0) {
            throw new Error(util.format('Out of fallback locations for "%s"', this.src))
        }
        const dest = this.fallback.shift()
        if (!dest) {throw new Error('Resource has no fallback destination')}
        this.dest = dest
    }
}

export default Resource
