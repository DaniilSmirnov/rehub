import fs from 'node:fs'
import request from 'postman-request'
import * as temp from 'temp'
export default (async function download(url: string|URL, options: string | (temp.AffixOptions & {jwt?: string}) | undefined, headers?: import('http').OutgoingHttpHeaders) {
    const path = temp.path(options)
    return new Promise<{path: string; name: string}>((resolve, reject) => {
        request(url.toString(), {headers: {...headers, ...(typeof options === 'object' && options.jwt ? {authorization: `Bearer ${options.jwt}`} : {})}}, (error, response, body) => {
            if (error || (response && response.statusCode >= 400)) {
                reject(error || body)
            }
            else {
                resolve({
                    path: path,
                    name: new URL(url).pathname.split('/').pop() || 'download'
                })
            }
        }).pipe(fs.createWriteStream(path))
    })
})
