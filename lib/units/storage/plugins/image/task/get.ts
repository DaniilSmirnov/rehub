import http from 'node:http'
import https from 'node:https'
import type {Readable} from 'node:stream'
import {forwardHeaders} from '../../../../../util/forward-headers.js'

// Streams a stored blob from the storage unit, with the client's credentials
export default function get(path: string, options: {storageUrl: string}, req: {headers: http.IncomingHttpHeaders}): Promise<Readable> {
    const target = new URL(path, options.storageUrl)
    const client = target.protocol === 'https:' ? https : http
    return new Promise((resolve, reject) => {
        client.get(target, {headers: forwardHeaders(req.headers)}, (res) => {
            if (res.statusCode !== 200) {
                res.resume()
                reject(new Error(`HTTP ${res.statusCode}`))
                return
            }
            resolve(res)
        }).on('error', reject)
    })
}
