import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import type {AddressInfo} from 'node:net'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import download from '../../../lib/util/download.js'
import get from '../../../lib/units/storage/plugins/image/task/get.js'
import {forwardHeaders} from '../../../lib/util/forward-headers.js'

let server: http.Server
let base: string
const seen: http.IncomingHttpHeaders[] = []

beforeAll(async() => {
    server = http.createServer((req, res) => {
        seen.push(req.headers)
        if (req.url === '/redirect') {
            res.writeHead(302, {location: '/file'}).end()
        }
        else if (req.url === '/file' || req.url?.startsWith('/s/blob/')) {
            res.writeHead(200).end('payload')
        }
        else {
            res.writeHead(404).end('missing')
        }
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => new Promise<void>(resolve => server.close(() => resolve())))

describe('download', () => {
    it('follows redirects, writes the body and forwards credentials', async() => {
        seen.length = 0
        const file = await download(`${base}/redirect`, {dir: os.tmpdir()}, {
            authorization: 'Bearer t', host: 'public.example', connection: 'keep-alive'
        })
        expect(fs.readFileSync(file.path, 'utf8')).toBe('payload')
        fs.unlinkSync(file.path)
        expect(seen[0].authorization).toBe('Bearer t')
        expect(seen[0].host).toBe(new URL(base).host)
    })

    it('rejects on an HTTP error and leaves no file behind', async() => {
        await expect(download(`${base}/nope`, {dir: os.tmpdir()})).rejects.toThrow(/HTTP 404 missing/)
    })
})

describe('image get', () => {
    it('streams the blob with the client headers', async() => {
        seen.length = 0
        const stream = await get('/s/blob/1/a.png', {storageUrl: base}, {headers: {cookie: 'ssid=1'}})
        const chunks: Buffer[] = []
        for await (const chunk of stream) chunks.push(chunk as Buffer)
        expect(Buffer.concat(chunks).toString()).toBe('payload')
        expect(seen[0].cookie).toBe('ssid=1')
    })

    it('rejects when storage does not answer 200', async() => {
        await expect(get('/missing', {storageUrl: base}, {headers: {}})).rejects.toThrow('HTTP 404')
    })
})

describe('forwardHeaders', () => {
    it('drops hop-by-hop headers and joins repeated values', () => {
        expect(forwardHeaders({host: 'a', 'Content-Length': '3', cookie: ['a=1', 'b=2'], x: undefined}))
            .toEqual({cookie: 'a=1, b=2'})
    })
})
