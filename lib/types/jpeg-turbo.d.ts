declare module '@julusian/jpeg-turbo' {
    interface CompressOptions {
        format: number
        width: number
        height: number
        quality?: number
        subsampling?: number
        stride?: number
    }
    const jpegTurbo: {
        FORMAT_RGB: number
        FORMAT_BGR: number
        FORMAT_RGBX: number
        FORMAT_BGRX: number
        FORMAT_RGBA: number
        FORMAT_BGRA: number
        SAMP_444: number
        SAMP_422: number
        SAMP_420: number
        compressSync(raw: Buffer, options: CompressOptions): Buffer
        compressSync(raw: Buffer, out: Buffer, options: CompressOptions): Buffer
        compress(raw: Buffer, options: CompressOptions): Promise<Buffer>
    }
    export default jpegTurbo
}
