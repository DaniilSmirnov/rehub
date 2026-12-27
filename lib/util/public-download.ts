import dns from 'node:dns'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import {pipeline} from 'node:stream/promises'
import * as temp from 'temp'
import type {DownloadedFile} from './download.js'

/*
 * Downloads a URL that a user gave, for the storage unit. The server must not become a
 * way into the networks it can reach: cloud metadata (169.254.169.254), localhost, and
 * the private networks the other units live on. Every address a host name resolves to is
 * checked as the connection is made, so a name that later resolves elsewhere (DNS
 * rebinding) is checked again, and every redirect is checked like the first URL.
 */

// Never reachable, whatever the options say
const ALWAYS_BLOCKED = new net.BlockList()
ALWAYS_BLOCKED.addSubnet('0.0.0.0', 8, 'ipv4')
ALWAYS_BLOCKED.addSubnet('127.0.0.0', 8, 'ipv4')
ALWAYS_BLOCKED.addSubnet('169.254.0.0', 16, 'ipv4')
ALWAYS_BLOCKED.addSubnet('224.0.0.0', 3, 'ipv4')
ALWAYS_BLOCKED.addAddress('::', 'ipv6')
ALWAYS_BLOCKED.addAddress('::1', 'ipv6')
ALWAYS_BLOCKED.addSubnet('fe80::', 10, 'ipv6')
ALWAYS_BLOCKED.addSubnet('ff00::', 8, 'ipv6')

// Private networks: blocked unless the installation allows them
const PRIVATE = new net.BlockList()
PRIVATE.addSubnet('10.0.0.0', 8, 'ipv4')
PRIVATE.addSubnet('172.16.0.0', 12, 'ipv4')
PRIVATE.addSubnet('192.168.0.0', 16, 'ipv4')
PRIVATE.addSubnet('100.64.0.0', 10, 'ipv4')
PRIVATE.addSubnet('198.18.0.0', 15, 'ipv4')
PRIVATE.addSubnet('fc00::', 7, 'ipv6')

const MAX_REDIRECTS = 5

export interface PublicDownloadOptions {
    dir?: string
    // Lets the server fetch from private networks (10/8, 172.16/12, 192.168/16, fc00::/7),
    // for installations whose app builds live on an internal server
    allowPrivate?: boolean
}

export class ForbiddenAddressError extends Error {}

const ipv4OfMapped = (address: string) => {
    const match = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
    return match ? match[1] : null
}

export const isAddressAllowed = (address: string, allowPrivate = false): boolean => {
    const mapped = ipv4OfMapped(address)
    const ip = mapped ?? address
    const family = net.isIP(ip) === 6 ? 'ipv6' : 'ipv4'
    if (!net.isIP(ip)) {
        return false
    }
    if (ALWAYS_BLOCKED.check(ip, family)) {
        return false
    }
    return allowPrivate || !PRIVATE.check(ip, family)
}

export const checkUrl = (raw: string, allowPrivate = false): URL => {
    let url: URL
    try {
        url = new URL(raw)
    }
    catch {
        throw new ForbiddenAddressError('Not a valid URL')
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new ForbiddenAddressError(`Downloads over ${url.protocol} are not allowed`)
    }
    if (url.username || url.password) {
        throw new ForbiddenAddressError('URLs with credentials are not allowed')
    }
    const host = url.hostname.replace(/^\[|\]$/g, '')
    if (net.isIP(host) && !isAddressAllowed(host, allowPrivate)) {
        throw new ForbiddenAddressError(`Downloads from ${host} are not allowed`)
    }
    return url
}

// A dns.lookup that refuses addresses the download may not reach
const guardedLookup = (allowPrivate: boolean): net.LookupFunction => (hostname, options, callback) => {
    dns.lookup(hostname, {...options, all: true}, (err, addresses) => {
        if (err) {
            return callback(err, '', 0)
        }
        const list = addresses as dns.LookupAddress[]
        const bad = list.find(entry => !isAddressAllowed(entry.address, allowPrivate))
        if (bad || !list.length) {
            return callback(new ForbiddenAddressError(`Downloads from ${hostname} are not allowed`), '', 0)
        }
        if (options.all) {
            return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list)
        }
        callback(null, list[0].address, list[0].family)
    })
}

const request = (url: URL, allowPrivate: boolean) => new Promise<http.IncomingMessage>((resolve, reject) => {
    const get = url.protocol === 'https:' ? https.get : http.get
    const req = get(url, {lookup: guardedLookup(allowPrivate), timeout: 60_000}, resolve)
    req.on('timeout', () => req.destroy(new Error(`Download of ${url.origin} timed out`)))
    req.on('error', reject)
})

export default async function publicDownload(raw: string, options: PublicDownloadOptions = {}): Promise<DownloadedFile> {
    const allowPrivate = options.allowPrivate ?? false
    let url = checkUrl(raw, allowPrivate)
    for (let redirects = 0; ; redirects++) {
        const response = await request(url, allowPrivate)
        const status = response.statusCode ?? 0
        if (status >= 300 && status < 400 && response.headers.location) {
            response.resume()
            if (redirects >= MAX_REDIRECTS) {
                throw new Error('Too many redirects')
            }
            url = checkUrl(new URL(response.headers.location, url).toString(), allowPrivate)
            continue
        }
        if (status < 200 || status >= 300) {
            response.resume()
            throw new Error(`Download of ${url.origin}${url.pathname} failed: HTTP ${status}`)
        }
        const path = temp.path({dir: options.dir})
        try {
            await pipeline(response, fs.createWriteStream(path))
        }
        catch (err) {
            await fs.promises.unlink(path).catch(() => {})
            throw err
        }
        return {path}
    }
}
