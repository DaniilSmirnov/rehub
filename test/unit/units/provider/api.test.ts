import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {AddressInfo} from 'node:net'
import {createProviderApi} from '../../../../lib/units/provider/remote-devices/api.ts'
import {ConflictError} from '../../../../lib/units/provider/remote-devices/manager.ts'

/* HTTP mapping only: the manager is covered by its own tests */
describe('provider API', () => {
    let devices: any
    let base: string
    let close: () => Promise<void>

    beforeEach(async() => {
        devices = {
            list: vi.fn(() => []),
            get: vi.fn((serial: string) => serial === '10.0.0.5:5555' ? {serial, state: 'active', acquired: true, owner: 'u@x'} : undefined),
            webhooks: {subscriptions: () => ({})},
            connect: vi.fn((request: any) => ({serial: `${request.host}:${request.port}`})),
            disconnect: vi.fn((host: string, port: number) => host === 'known' ? `${host}:${port}` : null)
        }
        const {app} = createProviderApi({host: '127.0.0.1', port: 0, providerName: 'p1', devices})
        const server = app.listen(0)
        await new Promise(resolve => server.once('listening', resolve))
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/remote-devices`
        close = () => new Promise(resolve => server.close(() => resolve()))
    })

    afterEach(() => close())

    const post = (body: string) => fetch(base, {method: 'POST', headers: {'Content-Type': 'application/json'}, body})

    it('connects with host and port only', async() => {
        const res = await post(JSON.stringify({host: '10.0.0.5', port: 5555}))
        expect(res.status).toBe(202)
        expect(await res.json()).toEqual({provider: 'p1', type: 'adb', serial: '10.0.0.5:5555'})
    })

    it('accepts null optional fields', async() => {
        const res = await post(JSON.stringify({
            host: '10.0.0.5', port: 5555, connectUrl: null, silent: null, emails: null,
            groupId: null, idleTtl: null, webhook: null
        }))
        expect(res.status).toBe(202)
    })

    it('answers 400 to a request without port', async() => {
        const res = await post(JSON.stringify({host: '10.0.0.5'}))
        expect(res.status).toBe(400)
        expect((await res.json()).error).toMatch(/port/)
    })

    it('answers 400 to malformed JSON', async() => {
        expect((await post('{')).status).toBe(400)
    })

    it('answers 409 to a duplicate', async() => {
        devices.connect.mockImplementationOnce(() => { throw new ConflictError('already connected') })
        expect((await post(JSON.stringify({host: '10.0.0.5', port: 5555}))).status).toBe(409)
    })

    it('shows a device by its serial', async() => {
        const res = await fetch(`${base}/10.0.0.5:5555`)
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({device: {type: 'adb', serial: '10.0.0.5:5555', state: 'active', acquired: true, owner: 'u@x'}})

        expect((await fetch(`${base}/${encodeURIComponent('[::1]:5555')}`)).status).toBe(404)
        expect(devices.get).toHaveBeenLastCalledWith('[::1]:5555')
    })

    it('disconnects', async() => {
        const res = await fetch(`${base}/known/5555`, {method: 'DELETE'})
        expect(res.status).toBe(202)
        expect(await res.json()).toEqual({provider: 'p1', serial: 'known:5555'})
        expect(devices.disconnect).toHaveBeenCalledWith('known', 5555)

        expect((await fetch(`${base}/unknown/5555`, {method: 'DELETE'})).status).toBe(404)
    })
    it('refuses an unauthenticated listener outside loopback', () => {
        expect(() => createProviderApi({host: '0.0.0.0', port: 0, providerName: 'p1', devices}))
            .toThrow(/api-token/)
    })

    it('checks the provider Bearer token for every method before invoking the manager', async () => {
        const {app} = createProviderApi({host: '0.0.0.0', port: 0, providerName: 'p1', devices, token: 'provider-token'})
        const server = app.listen(0, '127.0.0.1')
        await new Promise(resolve => server.once('listening', resolve))
        const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/remote-devices`
        try {
            for (const method of ['GET', 'POST', 'DELETE']) {
                for (const authorization of ['', 'Bearer wrong', 'Basic provider-token']) {
                    expect((await fetch(url, {method, headers: {authorization}})).status).toBe(401)
                }
            }
            expect(devices.list).not.toHaveBeenCalled()
            expect(devices.connect).not.toHaveBeenCalled()
            expect(devices.disconnect).not.toHaveBeenCalled()
            const res = await fetch(url, {headers: {authorization: 'Bearer provider-token'}})
            expect(res.status).toBe(200)
            expect(devices.list).toHaveBeenCalledTimes(1)
        }
        finally {
            await new Promise<void>(resolve => server.close(() => resolve()))
        }
    })

})

describe('provider API: VNC and Tizen devices', () => {
    let devices: any
    let workers: any
    let base: string
    let close: () => Promise<void>

    const start = async(withWorkers = true) => {
        devices = {
            list: vi.fn(() => [{serial: '10.0.0.5:5555', state: 'active'}]),
            get: vi.fn(() => undefined),
            webhooks: {subscriptions: () => ({})},
            connect: vi.fn(),
            disconnect: vi.fn(() => null)
        }
        workers = {
            list: vi.fn(() => [{type: 'vnc', serial: 'vnc-10.0.0.7-5900', state: 'active'}]),
            get: vi.fn((serial: string) => serial === 'vnc-10.0.0.7-5900' ? {type: 'vnc', serial} : undefined),
            connect: vi.fn(async(request: any) => ({serial: `${request.type}-${request.host}-${request.port}`})),
            disconnect: vi.fn((host: string, port: number) => host === '10.0.0.7' ? `vnc-${host}-${port}` : undefined)
        }
        const {app} = createProviderApi({
            host: '127.0.0.1', port: 0, providerName: 'p1', devices, workers: withWorkers ? workers : undefined
        })
        const server = app.listen(0)
        await new Promise(resolve => server.once('listening', resolve))
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/remote-devices`
        close = () => new Promise(resolve => server.close(() => resolve()))
    }

    afterEach(() => close())

    const post = (body: unknown) =>
        fetch(base, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})

    it('connects a VNC device through its worker manager', async() => {
        await start()
        const res = await post({type: 'vnc', host: '10.0.0.7', port: 5900, password: 'p w', name: 'Kiosk'})
        expect(res.status).toBe(202)
        expect(await res.json()).toEqual({provider: 'p1', type: 'vnc', serial: 'vnc-10.0.0.7-5900'})
        expect(workers.connect).toHaveBeenCalledWith(expect.objectContaining({type: 'vnc', password: 'p w', name: 'Kiosk'}))
        expect(devices.connect).not.toHaveBeenCalled()
    })

    it('lists every kind of device and shows one by serial', async() => {
        await start()
        expect((await (await fetch(base)).json()).devices).toEqual([
            {type: 'adb', serial: '10.0.0.5:5555', state: 'active'},
            {type: 'vnc', serial: 'vnc-10.0.0.7-5900', state: 'active'}
        ])
        expect((await (await fetch(`${base}/vnc-10.0.0.7-5900`)).json()).device).toEqual({type: 'vnc', serial: 'vnc-10.0.0.7-5900'})
    })

    it('disconnects a worker device by address before trying adb', async() => {
        await start()
        const res = await fetch(`${base}/10.0.0.7/5900`, {method: 'DELETE'})
        expect(await res.json()).toEqual({provider: 'p1', serial: 'vnc-10.0.0.7-5900'})
        expect(devices.disconnect).not.toHaveBeenCalled()
    })

    it('answers 400 to an unknown type, adb-only fields or a provider without workers', async() => {
        await start()
        expect((await post({type: 'ios', host: 'h', port: 1})).status).toBe(400)
        const silent = await post({type: 'vnc', host: 'h', port: 1, silent: true})
        expect(silent.status).toBe(400)
        expect((await silent.json()).error).toMatch(/silent/)
        await close()

        await start(false)
        const res = await post({type: 'tizen', host: 'h', port: 26101})
        expect(res.status).toBe(400)
        expect((await res.json()).error).toMatch(/not enabled/)
    })

    it('answers 503 when the provider has no free ports', async() => {
        await start()
        const {CapacityError} = await import('../../../../lib/units/provider/remote-devices/workers.ts')
        workers.connect.mockRejectedValueOnce(new CapacityError('No free ports'))
        expect((await post({type: 'vnc', host: 'h', port: 1})).status).toBe(503)
    })
})
