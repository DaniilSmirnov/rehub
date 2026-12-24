// RFB is negotiated as little-endian 32-bit true colour, so every pixel arrives as
// B, G, R, padding. The framebuffer keeps that layout as is: rectangles are copied row by row
// and the JPEG encoder reads BGRX directly.
export interface RawRect {
    x: number
    y: number
    width: number
    height: number
    encoding: number
    data?: Buffer
    src?: {x: number, y: number}
}

export default class Framebuffer {
    readonly width: number
    readonly height: number
    readonly data: Buffer

    constructor(width: number, height: number, maxPixels = 16777216) {
        if (!Number.isInteger(width) || !Number.isInteger(height) ||
            width < 1 || height < 1 || width * height > maxPixels) {
            throw new Error('Unsupported VNC framebuffer size')
        }
        this.width = width
        this.height = height
        this.data = Buffer.alloc(width * height * 4)
    }

    check(x: number, y: number, width: number, height: number) {
        if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 ||
            width < 0 || height < 0 || x + width > this.width || y + height > this.height) {
            throw new Error('VNC rectangle outside framebuffer')
        }
    }

    apply(rect: RawRect) {
        const {x, y, width, height} = rect
        this.check(x, y, width, height)
        const rowBytes = width * 4
        if (rect.encoding === 1 && rect.src) {
            this.check(rect.src.x, rect.src.y, width, height)
            // Snapshot before copying: source and destination may overlap vertically.
            const copy = Buffer.alloc(width * height * 4)
            for (let row = 0; row < height; row++) {
                const start = ((rect.src.y + row) * this.width + rect.src.x) * 4
                this.data.copy(copy, row * rowBytes, start, start + rowBytes)
            }
            for (let row = 0; row < height; row++) {
                copy.copy(this.data, ((y + row) * this.width + x) * 4, row * rowBytes, (row + 1) * rowBytes)
            }
            return
        }
        if (rect.encoding !== 0 || !rect.data || rect.data.length !== width * height * 4) {
            throw new Error('Unsupported VNC rectangle')
        }
        for (let row = 0; row < height; row++) {
            rect.data.copy(this.data, ((y + row) * this.width + x) * 4, row * rowBytes, (row + 1) * rowBytes)
        }
    }
}
