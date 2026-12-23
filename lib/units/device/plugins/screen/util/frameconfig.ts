import util from 'util';

interface Size {width: number; height: number}
interface Projection extends Size {rotation: number}
class FrameConfig {
    declare realWidth: number
    declare realHeight: number
    declare virtualWidth: number
    declare virtualHeight: number
    declare rotation: number
    declare quality: number

    constructor(real: Size, virtual: Projection, quality: number) {
        this.realWidth = real.width
        this.realHeight = real.height
        this.virtualWidth = virtual.width
        this.virtualHeight = virtual.height
        this.rotation = virtual.rotation
        this.quality = quality
    }
    toString(): string {
        return util.format('%dx%d@%dx%d/%d', this.realWidth, this.realHeight, this.virtualWidth, this.virtualHeight, this.rotation)
    }
}

export default FrameConfig
