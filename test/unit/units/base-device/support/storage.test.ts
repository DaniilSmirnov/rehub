import {afterEach, describe, expect, it, vi} from 'vitest'
import storage from '../../../../../lib/units/base-device/support/storage.js'
import type {DeviceOptions} from '../../../../../lib/types/device-options.js'
import {partial} from '../../../support/partial.js'
afterEach(() => vi.unstubAllGlobals())
describe('device storage download credentials', () => {
    it.each([
        ['/s/blob/id/apk', true],
        ['https://storage.example/s/blob/id/apk', true],
        ['https://external.example/app.apk', false],
        ['//external.example/app.apk', false],
        ['https://storage.example.evil/app.apk', false],
    ])('only attaches credentials to the configured storage origin: %s', async (href, trusted) => {
        const request = vi.fn(async (_url: string, _init: RequestInit) => ({status: 200, body: new ReadableStream({start(c) {c.close()}})}))
        vi.stubGlobal('fetch', request)
        const plugin = await storage.consume(partial<DeviceOptions>({storageUrl: 'https://storage.example/', serial: 's1'}))
        await plugin.get(href, 'rc', 'private-jwt')
        const headers = request.mock.calls[0]?.[1].headers
        if (trusted) expect(headers).toEqual({channel: 'rc', Authorization: 'Bearer private-jwt', device: 's1'})
        else expect(headers).toEqual({})
    })
})
