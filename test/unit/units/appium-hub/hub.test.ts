import http from 'node:http'
import type {AddressInfo} from 'node:net'
import express from 'express'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createHub} from '../../../../lib/units/appium-hub/hub.js'
import {RehubError} from '../../../../lib/units/appium-hub/rehub-client.js'

const listen = (app: express.Express) => new Promise<{url: string, server: http.Server}>(resolve => {
    const server = http.createServer(app).listen(0, '127.0.0.1', () => {
        resolve({url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server})
    })
})

// A fake Appium: records what it got and answers like Appium does
function fakeAppium() {
    const app = express()
    const created: any[] = []
    const deleted: string[] = []
    const commands: {method: string, url: string, body: any}[] = []
    let failCreate = false
    app.use(express.json())
    app.post('/session', (req, res) => {
        created.push(req.body)
        if (failCreate) {
            return res.status(500).json({value: {error: 'session not created', message: 'no driver', stacktrace: ''}})
        }
        res.json({value: {sessionId: `sid${created.length}`, capabilities: req.body.capabilities.alwaysMatch}})
    })
    app.delete('/session/:id', (req, res) => {
        deleted.push(req.params.id)
        res.json({value: null})
    })
    app.all('/session/:id/*', (req, res) => {
        commands.push({method: req.method, url: req.url, body: req.body})
        res.json({value: {echo: req.url}})
    })
    return {app, created, deleted, commands, failCreate: () => {
        failCreate = true
    }}
}

describe('Appium hub', () => {
    let appium: ReturnType<typeof fakeAppium>
    let servers: http.Server[]
    let hubUrl: string
    let hub: ReturnType<typeof createHub>
    const rehub = {
        acquire: vi.fn(),
        release: vi.fn(async() => {}),
    }
    const adb = {connect: vi.fn(async() => {}), disconnect: vi.fn(async() => {})}

    beforeEach(async() => {
        vi.clearAllMocks()
        rehub.acquire.mockResolvedValue({serial: 'S1', platform: 'android', remoteConnectUrl: 'provider:7401', groupId: 'g1'})
        appium = fakeAppium()
        const appiumServer = await listen(appium.app)
        hub = createHub({
            appiumUrl: appiumServer.url,
            adbHost: 'adb',
            adbPort: 5037,
            systemPortStart: 8200,
            systemPortCount: 1,
            createTimeout: 5000,
        }, {rehub: rehub as any, adb, log: {info() {}, warn() {}, error() {}}})
        const hubServer = await listen(hub.app)
        hubUrl = hubServer.url
        servers = [appiumServer.server, hubServer.server]
    })

    afterEach(async() => {
        await hub.close()
        servers.forEach(server => server.close())
    })

    const newSession = (caps: object, headers: Record<string, string> = {}) =>
        fetch(`${hubUrl}/wd/hub/session`, {
            method: 'POST',
            headers: {'content-type': 'application/json', ...headers},
            body: JSON.stringify({capabilities: {alwaysMatch: caps}}),
        })

    it('takes a device, opens the session on Appium and relays its commands', async() => {
        const response = await newSession({platformName: 'Android', 'rehub:token': 'tok', 'rehub:model': 'Pixel'})
        expect(response.status).toBe(200)
        const {value} = await response.json() as any
        expect(value.sessionId).toBe('sid1')

        expect(rehub.acquire).toHaveBeenCalledWith('tok', expect.objectContaining({model: 'Pixel', platform: 'android'}),
            expect.stringMatching(/^appium-/))
        expect(adb.connect).toHaveBeenCalledWith('provider:7401')
        expect(appium.created[0].capabilities.alwaysMatch).toMatchObject({
            'appium:udid': 'provider:7401',
            'appium:remoteAdbHost': 'adb',
            'appium:systemPort': 8200,
        })
        expect(appium.created[0].capabilities.alwaysMatch['rehub:token']).toBeUndefined()

        const command = await fetch(`${hubUrl}/wd/hub/session/sid1/element`, {
            method: 'POST',
            headers: {'content-type': 'application/json'},
            body: JSON.stringify({using: 'id', value: 'x'}),
        })
        expect(await command.json()).toEqual({value: {echo: '/session/sid1/element'}})
        expect(appium.commands[0].body).toEqual({using: 'id', value: 'x'})

        const ended = await fetch(`${hubUrl}/wd/hub/session/sid1`, {method: 'DELETE'})
        expect(ended.status).toBe(200)
        expect(appium.deleted).toEqual(['sid1'])
        expect(adb.disconnect).toHaveBeenCalledWith('provider:7401')
        expect(rehub.release).toHaveBeenCalledWith('tok', expect.objectContaining({serial: 'S1', groupId: 'g1'}))
        expect(hub.sessions.size).toBe(0)
    })

    it('reads the token from the Authorization header and works without /wd/hub', async() => {
        const response = await fetch(`${hubUrl}/session`, {
            method: 'POST',
            headers: {'content-type': 'application/json', authorization: 'Bearer header-token'},
            body: JSON.stringify({capabilities: {alwaysMatch: {platformName: 'Android'}}}),
        })
        expect(response.status).toBe(200)
        expect(rehub.acquire.mock.calls[0][0]).toBe('header-token')
    })

    // A session id seen in a log must not be enough to drive someone else's device
    it('takes commands only with the token the session was created with', async() => {
        await fetch(`${hubUrl}/session`, {
            method: 'POST',
            headers: {'content-type': 'application/json', authorization: 'Bearer header-token'},
            body: JSON.stringify({capabilities: {alwaysMatch: {platformName: 'Android'}}}),
        })
        const send = (headers: Record<string, string>) => fetch(`${hubUrl}/session/sid1/element`, {
            method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: '{}'
        })
        expect((await send({})).status).toBe(404)
        expect((await send({authorization: 'Bearer other-token'})).status).toBe(404)
        expect((await fetch(`${hubUrl}/session/sid1`, {method: 'DELETE'})).status).toBe(404)
        expect(appium.commands).toHaveLength(0)
        expect((await send({authorization: 'Bearer header-token'})).status).toBe(200)
    })

    it('refuses a command with a token other than the capability one', async() => {
        await newSession({'rehub:token': 'tok'})
        const send = (headers: Record<string, string>) => fetch(`${hubUrl}/wd/hub/session/sid1/element`, {
            method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: '{}'
        })
        expect((await send({authorization: 'Bearer stolen'})).status).toBe(404)
        expect((await send({authorization: 'Bearer tok'})).status).toBe(200)
    })

    it('refuses a session without a token or with bad capabilities', async() => {
        const noToken = await newSession({platformName: 'Android'})
        expect(noToken.status).toBe(500)
        expect(((await noToken.json()) as any).value.error).toBe('session not created')

        const bad = await fetch(`${hubUrl}/wd/hub/session`, {
            method: 'POST',
            headers: {'content-type': 'application/json'},
            body: JSON.stringify({desiredCapabilities: {}}),
        })
        expect(bad.status).toBe(400)
        expect(rehub.acquire).not.toHaveBeenCalled()
    })

    it('says why no device was taken', async() => {
        rehub.acquire.mockRejectedValueOnce(new RehubError('Not Found (no free devices)', 404))
        const response = await newSession({'rehub:token': 'tok'})
        const {value} = await response.json() as any
        expect(value.message).toContain('Not Found (no free devices)')
    })

    it('releases the device when Appium cannot start the session', async() => {
        appium.failCreate()
        const response = await newSession({'rehub:token': 'tok'})
        expect(response.status).toBe(500)
        expect(((await response.json()) as any).value.message).toBe('no driver')
        expect(rehub.release).toHaveBeenCalledTimes(1)
        expect(adb.disconnect).toHaveBeenCalled()
        // The system port is free again for the next session
        appium.created.length = 0
        expect((await newSession({'rehub:token': 'tok'})).status).toBe(500)
        expect(appium.created).toHaveLength(1)
    })

    it('answers invalid session id for a session it does not know', async() => {
        const response = await fetch(`${hubUrl}/wd/hub/session/nope/url`)
        expect(response.status).toBe(404)
        expect(((await response.json()) as any).value.error).toBe('invalid session id')
    })

    it('refuses a session beyond its system ports, and ends idle sessions', async() => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
        try {
            await newSession({'rehub:token': 'tok', 'rehub:idleTimeout': 30})
            const second = await newSession({'rehub:token': 'tok'})
            expect(((await second.json()) as any).value.message).toContain('system ports')
            expect(rehub.acquire).toHaveBeenCalledTimes(1)

            await vi.advanceTimersByTimeAsync(31_000)
            await vi.waitFor(() => expect(appium.deleted).toEqual(['sid1']))
            expect(hub.sessions.size).toBe(0)
            expect(rehub.release).toHaveBeenCalledTimes(1)
        }
        finally {
            vi.useRealTimers()
        }
    })
})
