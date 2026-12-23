import Promise from 'bluebird'
import request from 'postman-request'
import stream from 'stream'
import url from 'url'
import util from 'util'
export default (function(path: string, options: { storageUrl: string }, req: { headers: import('http').IncomingHttpHeaders }) {
    return new Promise<stream.Readable>(function(resolve, reject) {
        let res = request.get(url.resolve(options.storageUrl, path), {
            headers: req.headers
        })
        const ret = res.pipe(new stream.PassThrough())
        res.on('response', function(res) {
            if (res.statusCode !== 200) {
                reject(new Error(util.format('HTTP %d', res.statusCode)))
            }
            else {
                resolve(ret)
            }
        })
            .on('error', reject)
    })
})
