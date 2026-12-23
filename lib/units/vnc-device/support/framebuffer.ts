import {isRecord} from '../../../util/validation.js'
// RFB is negotiated as little-endian 32-bit true colour (B, G, R, padding).
export default class Framebuffer {
    declare width: number
    declare height: number
    declare data: Buffer<ArrayBuffer>

    constructor(width: number, height: number, maxPixels = 16777216) {
        if (!Number.isInteger(width) || !Number.isInteger(height) ||
            width < 1 || height < 1 || width * height > maxPixels) {
            throw new Error('Unsupported VNC framebuffer size')
        }
        this.width = width
        this.height = height
        this.data = Buffer.alloc(width * height * 4)
        for (let i = 3; i < this.data.length; i += 4) {
            this.data[i] = 255
        }
    }

    check(x: number, y: number, width: number, height: number) {
        if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 ||
            width < 0 || height < 0 || x + width > this.width || y + height > this.height) {
            throw new Error('VNC rectangle outside framebuffer')
        }
    }

    apply(rect: unknown) {
        if (!isRecord(rect)) {throw new TypeError('Invalid VNC rectangle')}
        const {x, y, width, height} = rect
        if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number') {
            throw new TypeError('Invalid VNC rectangle coordinates')
        }
        this.check(x, y, width, height)
        if (rect.encoding === 1) {
            if (!isRecord(rect.src) || typeof rect.src.x !== 'number' || typeof rect.src.y !== 'number') {
                throw new TypeError('Invalid VNC copy source')
            }
            this.check(rect.src.x, rect.src.y, width, height)
            // Snapshot before copying: source and destination may overlap vertically.
            const copy = Buffer.alloc(width * height * 4)
            for (let row = 0; row < height; row++) {
                const start = ((rect.src.y + row) * this.width + rect.src.x) * 4
                this.data.copy(copy, row * width * 4, start, start + width * 4)
            }
            for (let row = 0; row < height; row++) {
                copy.copy(this.data, ((y + row) * this.width + x) * 4,
                    row * width * 4, (row + 1) * width * 4)
            }
            return
        }
        if (rect.encoding !== 0 || !Buffer.isBuffer(rect.data) || rect.data.length !== width * height * 4) {
            throw new Error('Unsupported VNC rectangle')
        }
        for (let row = 0; row < height; row++) {
            for (let col = 0; col < width; col++) {
                const src = (row * width + col) * 4
                const dst = ((y + row) * this.width + x + col) * 4
                this.data[dst] = rect.data[src + 2]
                this.data[dst + 1] = rect.data[src + 1]
                this.data[dst + 2] = rect.data[src]
                this.data[dst + 3] = 255
            }
        }
    }
}
