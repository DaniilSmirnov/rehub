import {isRecord} from '../../../util/validation.js'
import {errorStack as caughtErrorStack} from '../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import FormData from 'form-data'
import { createReadStream,createWriteStream } from 'fs'
import { unlink } from 'fs/promises'
import http from "http"
import https from "https"
import { Readable } from 'stream'
import { finished } from 'stream/promises'
import temp from 'tmp-promise'
import url from 'url'
import util from 'util'
import logger from '../../../util/logger.js'



interface FileMetadata {
    jwt: string
    filename?: string
    contentType?: string
    [key: string]: unknown
}

interface UploadedFile {
    href: string
    [key: string]: unknown
}

interface DownloadedFile {
    path: string
    cleanup: () => Promise<void>
}

interface UploadOptions {
    url: string
    headers?: Record<string, string>
}

function uploadFile(
    options: UploadOptions,
    stream: Readable,
    meta: FileMetadata
): Promise<{ statusCode: number; body: string }> {
    return new Promise((resolve, reject) => {
        const parsedUrl = new URL(options.url)
        const protocol = parsedUrl.protocol === 'https:' ? https : http

        const form = new FormData()
        form.append('file', stream, meta)

        const requestOptions: http.RequestOptions = {
            hostname: parsedUrl.hostname,
            port: parsedUrl.port,
            path: parsedUrl.pathname + parsedUrl.search,
            method: 'POST',
            headers: {
                ...options.headers,
                ...form.getHeaders()
            }
        }

        const req = protocol.request(requestOptions, (res) => {
            const chunks: Buffer[] = []

            res.on('data', (chunk) => {
                chunks.push(chunk)
            })

            res.on('end', () => {
                const body = Buffer.concat(chunks).toString()
                resolve({
                    statusCode: res.statusCode || 500,
                    body
                })
            })
        })

        req.on('error', (err) => {
            reject(err)
        })

        form.pipe(req)
    })
}

export default syrup.serial()
    .define((options) => {
        const log = logger.createLogger('base-device:support:storage')

        const plugin = {
            store: async (type: string, stream: Readable, meta: FileMetadata): Promise<UploadedFile> => {
                const uploadUrl = url.resolve(options.storageUrl, util.format('s/upload/%s', type))
                const headers = {
                    internal: 'Internal ' + meta.jwt
                }

                try {
                    const { statusCode, body } = await uploadFile(
                        { url: uploadUrl, headers },
                        stream,
                        meta
                    )

                    if (statusCode !== 201) {
                        log.error('Upload to %s failed: HTTP %s', uploadUrl, statusCode)
                        log.debug(body)
                        throw new Error(util.format('Upload to %s failed: HTTP %s', uploadUrl, statusCode))
                    }

                    const result = JSON.parse(body)
                    log.info('Uploaded to %s', result.resources.file.href)
                    return result.resources.file
                } catch (err: unknown) {
                    if (err instanceof SyntaxError) {
                        log.error('Invalid JSON in response, err: %s', err)
                        throw err
                    }
                    log.error('Upload to %s failed: %s', uploadUrl, caughtErrorStack(err))
                    throw err
                }
            },

            storeByPath: (path: string, type: string, meta: FileMetadata): Promise<UploadedFile> =>
                plugin.store(type, createReadStream(path), meta),

            // Has the storage unit download an outside URL; answers the storage URL of the copy
            fetchThroughStorage: async (externalUrl: string, jwt: string): Promise<string> => {
                const res = await fetch(url.resolve(options.storageUrl, 's/download/blob'), {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`},
                    body: JSON.stringify({url: externalUrl})
                })
                if (res.status === 403) {
                    throw Error('Could not download file: the storage unit does not fetch from that address')
                }
                const body: unknown = await res.json().catch(() => null)
                const resourceHref = isRecord(body) && isRecord(body.resource) && typeof body.resource.href === 'string'
                    ? body.resource.href : null
                if (res.status !== 201 || !resourceHref) {
                    throw Error(`Could not download file. Storage returned status = ${res.status}`)
                }
                log.info('Storage downloaded %s to %s', externalUrl, resourceHref)
                return url.resolve(options.storageUrl, resourceHref)
            },

            get: async (href: string, channel: string, jwt: string): Promise<Readable> => {
                let apkUrl = url.resolve(options.storageUrl, href)
                // An app from anywhere else is fetched by the storage unit, which refuses
                // localhost, cloud metadata and private networks: the device must not reach
                // into the provider's network for whoever sends it a URL. The other server
                // never receives the user's DeviceHub credential either way.
                if (new URL(apkUrl).origin !== new URL(options.storageUrl).origin) {
                    apkUrl = await plugin.fetchThroughStorage(apkUrl, jwt)
                }
                const res = await fetch(apkUrl, {
                    headers: {channel, Authorization: `Bearer ${jwt}`, device: options.serial}
                })

                log.info('Reading %s returned: %s', apkUrl, res.status)

                if (res.status >= 300) {
                    throw Error(`Could not download file. Server returned status = ${res.status}, ${await res.text()}`)
                }
                if (res.body === null) {
                    throw Error(`Could not download file. Server returned no body and status = ${res.status}`)
                }

                const reader = res.body.getReader()
                return Readable.from((async function*() {
                    let completed = false
                    try {
                        while (true) {
                            const {done, value} = await reader.read()
                            if (done) {completed = true; return}
                            yield value
                        }
                    }
                    finally {
                        if (!completed) {await reader.cancel()}
                        reader.releaseLock()
                    }
                })(), {objectMode: false})
            },

            download: async (
                href: string,
                channel: string,
                jwt: string,
                localPath?: string,
                name?: string
            ): Promise<DownloadedFile> => {
                const fileStream = await plugin.get(href, channel, jwt)
                const file = (localPath && { path: localPath }) || await temp.file(name ? { name } : {})
                const writeStream = createWriteStream(file.path)

                log.info('Downloading to %s', file.path)

                await finished(fileStream.pipe(writeStream))

                return {
                    path: file.path,
                    cleanup: () =>
                        'cleanup' in file ? file.cleanup() : unlink(file.path)
                }
            }
        }

        return plugin
    })
