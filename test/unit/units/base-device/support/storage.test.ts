import {afterEach, describe, expect, it, vi} from 'vitest'
import storage from '../../../../../lib/units/base-device/support/storage.js'
import type {DeviceOptions} from '../../../../../lib/types/device-options.js'
import {partial} from '../../../support/partial.js'
afterEach(() => vi.unstubAllGlobals())

const emptyBody = () => new ReadableStream({start(c) {c.close()}})

describe('device storage downloads', () => {
    it.each(['/s/blob/id/apk', 'https://storage.example/s/blob/id/apk'])('reads %s from the storage unit with the user token', async href => {
        const request = vi.fn(async (_url: string, _init: RequestInit) => ({status: 200, body: emptyBody()}))
        vi.stubGlobal('fetch', request)
        const plugin = await storage.consume(partial<DeviceOptions>({storageUrl: 'https://storage.example/', serial: 's1'}))
        await plugin.get(href, 'rc', 'private-jwt')
        expect(request).toHaveBeenCalledTimes(1)
        expect(request.mock.calls[0][0]).toBe('https://storage.example/s/blob/id/apk')
        expect(request.mock.calls[0][1].headers).toEqual({channel: 'rc', Authorization: 'Bearer private-jwt', device: 's1'})
    })

    // The device must not fetch from the provider's network for whoever sends it a URL
    it.each([
        'https://external.example/app.apk',
        '//external.example/app.apk',
        'https://storage.example.evil/app.apk',
        'http://169.254.169.254/latest/meta-data/',
    ])('has the storage unit fetch %s and reads the copy', async href => {
        const request = vi.fn(async (target: string, _init: RequestInit) => target.endsWith('/s/download/blob')
            ? {status: 201, json: async () => ({success: true, resource: {href: '/s/blob/copy/app.apk'}})}
            : {status: 200, body: emptyBody()})
        vi.stubGlobal('fetch', request)
        const plugin = await storage.consume(partial<DeviceOptions>({storageUrl: 'https://storage.example/', serial: 's1'}))
        await plugin.get(href, 'rc', 'private-jwt')
        expect(request.mock.calls.map(call => call[0])).toEqual([
            'https://storage.example/s/download/blob', 'https://storage.example/s/blob/copy/app.apk'
        ])
        expect(JSON.parse(String(request.mock.calls[0][1].body))).toEqual({url: new URL(href, 'https://storage.example/').toString()})
        // Nothing goes to the outside address directly
        expect(request.mock.calls.some(call => !call[0].startsWith('https://storage.example/'))).toBe(false)
    })

    it('fails when the storage unit refuses the address', async() => {
        vi.stubGlobal('fetch', vi.fn(async () => ({status: 403, json: async () => ({success: false})})))
        const plugin = await storage.consume(partial<DeviceOptions>({storageUrl: 'https://storage.example/', serial: 's1'}))
        await expect(plugin.get('http://10.0.0.5/app.apk', 'rc', 'jwt')).rejects.toThrow(/does not fetch from that address/)
    })
})
