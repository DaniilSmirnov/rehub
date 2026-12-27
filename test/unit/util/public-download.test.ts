import http from 'node:http'
import type {AddressInfo} from 'node:net'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import publicDownload, {checkUrl, ForbiddenAddressError, isAddressAllowed} from '../../../lib/util/public-download.js'

describe('isAddressAllowed', () => {
    it.each(['127.0.0.1', '127.5.5.5', '0.0.0.0', '169.254.169.254', '::1', '::', 'fe80::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '224.0.0.1'])(
        'always refuses %s', address => {
            expect(isAddressAllowed(address)).toBe(false)
            expect(isAddressAllowed(address, true)).toBe(false)
        })

    it.each(['10.0.0.5', '172.16.1.1', '172.31.255.255', '192.168.0.10', '100.64.0.1', 'fd00::1', '::ffff:10.1.2.3'])(
        'refuses the private address %s unless private downloads are allowed', address => {
            expect(isAddressAllowed(address)).toBe(false)
            expect(isAddressAllowed(address, true)).toBe(true)
        })

    it.each(['8.8.8.8', '140.82.112.3', '2606:4700::1111', '172.32.0.1'])('allows the public address %s', address => {
        expect(isAddressAllowed(address)).toBe(true)
    })
})

describe('checkUrl', () => {
    it.each(['file:///etc/passwd', 'ftp://example.com/a', 'data:text/plain,hi', 'gopher://x', 'not a url'])('refuses %s', url => {
        expect(() => checkUrl(url)).toThrow(ForbiddenAddressError)
    })

    it.each(['http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/', 'http://user:pw@example.com/'])('refuses %s', url => {
        expect(() => checkUrl(url)).toThrow(ForbiddenAddressError)
    })

    it('accepts a public https URL', () => {
        expect(checkUrl('https://example.com/app.apk').hostname).toBe('example.com')
    })
})

describe('publicDownload', () => {
    let server: http.Server
    let port: number
    beforeAll(async() => {
        server = http.createServer((_req, res) => res.end('secret'))
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
        port = (server.address() as AddressInfo).port
    })
    afterAll(() => new Promise<void>(resolve => server.close(() => resolve())))

    it('does not fetch a name that resolves to loopback', async() => {
        await expect(publicDownload(`http://localhost:${port}/`)).rejects.toThrow(ForbiddenAddressError)
        await expect(publicDownload(`http://localhost:${port}/`, {allowPrivate: true})).rejects.toThrow(ForbiddenAddressError)
    })
})
