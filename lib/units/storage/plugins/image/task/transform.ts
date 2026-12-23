import Promise from 'bluebird';
import gm from 'gm';
import type { Readable } from 'node:stream';
export default (function(stream: Readable, options: {gravity?: string | null; crop?: {width: number; height: number} | null}) {
    return new Promise<Readable>(function(resolve, reject) {
        let transform = gm(stream)
        if (options.gravity) {
            transform.gravity(options.gravity)
        }
        if (options.crop) {
            transform.geometry(options.crop.width, options.crop.height, '^')
            transform.crop(options.crop.width, options.crop.height, 0, 0)
        }
        transform.stream(function(err, stdout) {
            if (err) {
                reject(err)
            }
            else {
                resolve(stdout)
            }
        })
    })
})
