import fs from 'node:fs'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import * as temp from 'temp'
import {forwardHeaders} from './forward-headers.js'

export interface DownloadedFile {
    path: string
    name?: string
}

// Downloads url into a temporary file. temp.path() picks the name from
// options (dir, prefix, suffix).
export default async function download(
    url: string,
    options: temp.AffixOptions | string,
    headers?: Record<string, string | string[] | undefined>
): Promise<DownloadedFile> {
    const path = temp.path(options)
    const response = await fetch(url, {headers: forwardHeaders(headers)})
    if (!response.ok || !response.body) {
        const body = await response.text().catch(() => '')
        throw new Error(`Download of ${url} failed: HTTP ${response.status}${body ? ` ${body}` : ''}`)
    }
    try {
        await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>), fs.createWriteStream(path))
    }
    catch (err) {
        await fs.promises.unlink(path).catch(() => {})
        throw err
    }
    return {path}
}
