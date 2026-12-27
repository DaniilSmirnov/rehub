import type {Api} from '../helpers/client.ts'
import {expectFailure, expectSuccess} from '../helpers/checks.ts'
import {ADMIN_EMAIL, FAKE_PROVIDER, LIVE_DEVICE_SERIAL, SILENT_DEVICE_SERIAL} from '../helpers/env.ts'
import {expect, test} from '../helpers/fixtures.ts'

// These suites drive `stf fake-device`, a device unit that answers every device command
// (booking, remote connect, install, screen recording, diagnostics) without real hardware
const serial = LIVE_DEVICE_SERIAL
const path = {serial}
const REMOTE_CONNECT_URL = /^[\w.-]+:\d+$/

/** Clients that may hold the device when a test ends: each one releases it */
const holders = new Set<Api>()
const holding = (api: Api) => {
    holders.add(api)
    return api
}

test.beforeAll(async({admin}) => {
    // The fake device registers itself a moment after it starts
    await expect.poll(async() => {
        const {data} = await admin.GET('/devices/{serial}', {params: {path}})
        return data?.device && {present: data.device.present, ready: data.device.ready}
    }, {message: `start ${serial} with \`stf fake-device --serial ${serial}\``, timeout: 30000}).toEqual({present: true, ready: true})
})

test.afterEach(async({admin}) => {
    holding(admin)
    for (const api of holders) {
        const {response} = await api.DELETE('/user/devices/{serial}', {params: {path}})
        expect([200, 403]).toContain(response.status)
    }
    holders.clear()
})

test.describe('Own devices @smoke', () => {
    test('books a device, connects to it remotely and releases it', async({users, clientFor}) => {
        const user = await users.service()
        const api = holding(user.api)

        const before = expectSuccess(await api.GET('/user/devices'), 200, 'Information about controlled devices')
        expect(before.devices.map(device => device.serial)).not.toContain(serial)

        expectSuccess(await api.POST('/user/devices', {body: {serial, timeout: 60000}}), 200, 'Device successfully added')
        expectFailure(await api.POST('/user/devices', {body: {serial}}), 403, 'Device is being used or not available')

        const other = await users.service()
        expectFailure(await clientFor(other.token).POST('/user/devices', {body: {serial}}),
            403, 'Device is being used or not available')

        const list = expectSuccess(await api.GET('/user/devices'), 200, 'Information about controlled devices')
        expect(list.devices.map(device => device.serial)).toContain(serial)
        // GET /devices finds the held device by its owner, as the shell tab asks for it
        const mine = expectSuccess(await api.GET('/devices', {params: {query: {owner: 'me', fields: 'serial,present,owner.email'}}}))
        expect(mine.devices).toEqual([{serial, present: true, owner: {email: user.email}}])
        const byEmail = expectSuccess(await other.api.GET('/devices', {params: {query: {owner: user.email, fields: 'serial'}}}))
        expect(byEmail.devices).toEqual([{serial}])
        const notMine = expectSuccess(await other.api.GET('/devices', {params: {query: {owner: 'me', fields: 'serial'}}}))
        expect(notMine.devices).toEqual([])
        const one = expectSuccess(await api.GET('/user/devices/{serial}', {params: {path}}), 200, 'Controlled device information')
        expect(one.device).toMatchObject({serial, owner: {email: user.email}, using: true})

        const connected = expectSuccess(await api.POST('/user/devices/{serial}/remoteConnect', {params: {path}}),
            200, 'Remote connection is enabled')
        expect(connected.remoteConnectUrl).toMatch(REMOTE_CONNECT_URL)
        expectSuccess(await api.DELETE('/user/devices/{serial}/remoteConnect', {params: {path}}),
            200, 'Device remote disconnected successfully')

        expectSuccess(await api.DELETE('/user/devices/{serial}', {params: {path}}), 200, 'Device successfully removed')
        expectFailure(await api.DELETE('/user/devices/{serial}', {params: {path}}),
            403, 'Releasing this device is not possible as it does not belong to you')
    })

    test('books a device named in the path @regression', async({users}) => {
        // POST /user/devices/{serial} used to look for the serial in the (always present, empty) body
        const user = await users.service()
        const api = holding(user.api)
        expectSuccess(await api.POST('/user/devices/{serial}', {params: {path}}), 200, 'Device successfully added')
        const one = expectSuccess(await api.GET('/user/devices/{serial}', {params: {path}}))
        expect(one.device).toMatchObject({serial, owner: {email: user.email}})
        expectSuccess(await api.DELETE('/user/devices/{serial}', {params: {path}}), 200, 'Device successfully removed')
    })
})

test.describe('Devices of a user, for admins', () => {
    test('books a device for a user and releases it @regression', async({admin, users}) => {
        const user = await users.service()
        holding(user.api)
        const email = user.email

        expectSuccess(await admin.POST('/users/{email}/devices/{serial}', {params: {path: {email, serial}, query: {timeout: 60000}}}),
            200, 'Device successfully added')

        const list = expectSuccess(await admin.GET('/users/{email}/devices', {params: {path: {email}}}),
            200, 'Information about controlled devices')
        expect(list.devices.map(device => device.serial)).toContain(serial)
        const one = expectSuccess(await admin.GET('/users/{email}/devices/{serial}', {params: {path: {email, serial}}}),
            200, 'Controlled device information')
        expect(one.device).toMatchObject({serial, owner: {email}})

        const connected = expectSuccess(await admin.POST('/users/{email}/devices/{serial}/remoteConnect',
            {params: {path: {email, serial}}}), 200, 'Remote connection is enabled')
        expect(connected.remoteConnectUrl).toMatch(REMOTE_CONNECT_URL)
        expectSuccess(await admin.DELETE('/users/{email}/devices/{serial}/remoteConnect', {params: {path: {email, serial}}}),
            200, 'Device remote disconnected successfully')

        expectSuccess(await admin.DELETE('/users/{email}/devices/{serial}', {params: {path: {email, serial}}}),
            200, 'Device successfully removed')
        const after = expectSuccess(await admin.GET('/users/{email}/devices', {params: {path: {email}}}))
        expect(after.devices.map(device => device.serial)).not.toContain(serial)
    })

    test('hands a device over with POST /devices/{serial}/use', async({admin, users}) => {
        const user = await users.service()
        const api = holding(user.api)
        const body = expectSuccess(await admin.POST('/devices/{serial}/use', {params: {path}, body: {email: user.email}}),
            200, 'Device is in use and remote connection is enabled')
        expect(body.remoteConnectUrl).toMatch(REMOTE_CONNECT_URL)

        const one = expectSuccess(await api.GET('/user/devices/{serial}', {params: {path}}))
        expect(one.device).toMatchObject({serial, owner: {email: user.email}})
        expectFailure(await admin.POST('/devices/{serial}/use', {params: {path}, body: {email: ADMIN_EMAIL}}),
            403, 'Device is currently in use or not available')
    })
})

test.describe('Screen recording', () => {
    test('records the screen of a booked device', async({users}) => {
        const user = await users.service()
        const api = holding(user.api)
        expectSuccess(await api.POST('/user/devices', {body: {serial}}))

        expectSuccess(await api.POST('/devices/{serial}/recording', {params: {path}, body: {bitRate: 2000000}}), 200, 'Recording')
        const recorded = expectSuccess(await api.DELETE('/devices/{serial}/recording', {params: {path}}), 200, 'Recorded')
        expect(recorded.files).toEqual([])
        expectFailure(await api.DELETE('/devices/{serial}/recording', {params: {path}}),
            400, 'Unable to stop recording: The screen is not being recorded')
    })

    test('only the holder of the device may record it', async({users}) => {
        const user = await users.service()
        expectFailure(await user.api.POST('/devices/{serial}/recording', {params: {path}}), 403, 'Forbidden (the device is not yours)')
        expectFailure(await user.api.DELETE('/devices/{serial}/recording', {params: {path}}), 403, 'Forbidden (the device is not yours)')
    })
})

test.describe('Connection diagnostics', () => {
    test('returns the diagnostics of a device and retries its connection', async({admin}) => {
        const diagnostics = expectSuccess(await admin.GET('/devices/{serial}/diagnostics', {params: {path}}))
        expect(diagnostics.diagnostics).toMatchObject({serial, status: 'connected'})
        const retried = expectSuccess(await admin.POST('/devices/{serial}/reconnect', {params: {path}}))
        expect(retried.diagnostics).toMatchObject({serial, status: 'retrying'})
    })

    test('only admins may read diagnostics or retry a connection', async({users}) => {
        const user = await users.service()
        expectFailure(await user.api.GET('/devices/{serial}/diagnostics', {params: {path}}), 403, 'Administrator access required')
        expectFailure(await user.api.POST('/devices/{serial}/reconnect', {params: {path}}), 403, 'Administrator access required')
    })
})

test.describe('Autotests on a live device', () => {
    test('takes the device, installs an app and gives a watch token', async({users}) => {
        const user = await users.service()
        const api = holding(user.api)
        const used = expectSuccess(await api.POST('/autotests/useDevice', {body: {serial}}),
            200, 'Device is in use and remote connection is enabled')
        expect(used.remoteConnectUrl).toMatch(REMOTE_CONNECT_URL)

        const watch = expectSuccess(await api.GET('/devices/{serial}/watch', {params: {path}}), 200, 'Watch token')
        expect(watch.token).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/)

        expectSuccess(await api.POST('/autotests/install/{serial}', {
            params: {path},
            body: {url: 'http://apps.invalid/app.apk'},
        }), 200, 'INSTALL_SUCCEEDED')
    })

    test('a device in use cannot be taken', async({users, clientFor}) => {
        const user = await users.service()
        holding(user.api)
        expectSuccess(await user.api.POST('/autotests/useDevice', {body: {serial}}))
        const other = await users.service()
        expectFailure(await clientFor(other.token).POST('/autotests/useDevice', {body: {serial}}),
            403, 'Device is currently in use or not available')
    })
})

test.describe('Silent devices', () => {
    test('returns a silent device to the email it allows', async({admin}) => {
        const body = expectSuccess(await admin.GET('/silent-devices/{provider}/{serial}', {
            params: {path: {provider: FAKE_PROVIDER, serial: SILENT_DEVICE_SERIAL}},
        }))
        expect(body.device).toMatchObject({serial: SILENT_DEVICE_SERIAL, silent: true, present: true})
    })

    test('a device that is not silent is not one', async({admin}) => {
        expectFailure(await admin.GET('/silent-devices/{provider}/{serial}', {
            params: {path: {provider: FAKE_PROVIDER, serial}},
        }), 404, 'not_silent')
    })
})
