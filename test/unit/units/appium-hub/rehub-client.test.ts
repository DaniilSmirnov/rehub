import {describe, expect, it} from 'vitest'
import {RehubClient, RehubError} from '../../../../lib/units/appium-hub/rehub-client.js'

// A fake rehub API: answers by method and path, and records the calls
function fakeApi(routes: Record<string, (body: any) => [number, any]>) {
    const calls: {method: string, path: string, auth: string, body: any}[] = []
    const fetchImpl = (async(url: string, init: any) => {
        const path = url.replace('https://rehub/api/v1', '')
        const body = init.body ? JSON.parse(init.body) : undefined
        calls.push({method: init.method, path, auth: init.headers.authorization, body})
        const key = `${init.method} ${path.split('?')[0]}`
        const [status, json] = routes[key]?.(body) ?? [404, {success: false, description: 'Not Found'}]
        return new Response(JSON.stringify(json), {status})
    }) as typeof fetch
    return {calls, client: new RehubClient('https://rehub/api/v1/', fetchImpl)}
}

const request = {timeout: 600, idleTimeout: 60}

describe('RehubClient', () => {
    it('takes a matching device through autotests and connects it', async() => {
        const {calls, client} = fakeApi({
            'GET /autotests': () => [200, {success: true, group: {id: 'g1', devices: [{serial: 'S1', platform: 'Android'}]}}],
            'POST /autotests/useDevice': () => [200, {success: true, remoteConnectUrl: 'provider:7401'}],
        })
        const lease = await client.acquire('tok', {...request, platform: 'android', model: 'Pixel 8', wait: 60}, 'run1')
        expect(lease).toEqual({serial: 'S1', platform: 'android', remoteConnectUrl: 'provider:7401', groupId: 'g1'})
        const query = new URLSearchParams(calls[0].path.split('?')[1])
        expect(Object.fromEntries(query)).toEqual({
            amount: '1', need_amount: 'true', timeout: '600', run: 'run1', model: 'Pixel 8', type: 'android', wait: '60',
        })
        expect(calls[0].auth).toBe('Bearer tok')
        expect(calls[1].body).toEqual({serial: 'S1'})
    })

    it('takes the device named by udid and learns its platform', async() => {
        const {calls, client} = fakeApi({
            'GET /devices/IOS1': () => [200, {success: true, device: {serial: 'IOS1', ios: true}}],
            'POST /autotests/useDevice': () => [200, {success: true, remoteConnectUrl: 'http://provider:8100'}],
        })
        const lease = await client.acquire('tok', {...request, udid: 'IOS1'}, 'run1')
        expect(lease).toEqual({serial: 'IOS1', platform: 'ios', remoteConnectUrl: 'http://provider:8100', groupId: undefined})
        expect(calls.map(c => c.method + ' ' + c.path)).toEqual(['GET /devices/IOS1', 'POST /autotests/useDevice'])
    })

    it('gives the group back when the device cannot be connected', async() => {
        const {calls, client} = fakeApi({
            'GET /autotests': () => [200, {success: true, group: {id: 'g1', devices: [{serial: 'S1'}]}}],
            'POST /autotests/useDevice': () => [403, {success: false, description: 'Device is already in use'}],
            'DELETE /autotests': () => [200, {success: true}],
        })
        await expect(client.acquire('tok', request, 'run1')).rejects.toThrow(new RehubError('Device is already in use', 403))
        expect(calls.at(-1)).toMatchObject({method: 'DELETE', path: '/autotests?group=g1'})
    })

    it('says when no device matched', async() => {
        const {client} = fakeApi({
            'GET /autotests': () => [200, {success: true, group: {id: 'g1', devices: []}}],
            'DELETE /autotests': () => [200, {success: true}],
        })
        await expect(client.acquire('tok', request, 'run1')).rejects.toThrow('No free device')
    })

    it('releases the device and its group, even if one of them fails', async() => {
        const {calls, client} = fakeApi({
            'DELETE /user/devices/S1': () => [500, {success: false}],
            'DELETE /autotests': () => [200, {success: true}],
        })
        await client.release('tok', {serial: 'S1', platform: 'android', remoteConnectUrl: 'p:1', groupId: 'g1'})
        expect(calls.map(c => c.method + ' ' + c.path)).toEqual(['DELETE /user/devices/S1', 'DELETE /autotests?group=g1'])
    })
})
