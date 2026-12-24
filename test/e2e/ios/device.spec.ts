import { expect, test, type APIRequestContext } from '@playwright/test'
import { DeviceHubMockLoginPage } from '../pageObjects/mockLogin'
import { DeviceHubDeviceScreenPage } from '../pageObjects/controlPage/DeviceScreen'
import { countCanvasColors } from '../helpers/utils/canvas'
import { readJson, type DeviceResponse, type MockLoginResponse } from '../helpers/api'

const serial = process.env.IOS_E2E_UDID
if (!serial) throw new Error('IOS_E2E_UDID is required. Use npm run test:e2e:ios from the repository root.')
const devicePath = `/api/v1/devices/${encodeURIComponent(serial)}`
const email = 'ios-e2e@example.com'
const tokens = new WeakMap<APIRequestContext, string>()
const headers = (request: APIRequestContext) => ({ Authorization: `Bearer ${tokens.get(request)}` })

async function device(request: APIRequestContext) {
    const response = await request.get(devicePath, { headers: headers(request) })
    expect(response.ok(), await response.text()).toBe(true)
    return (await readJson<DeviceResponse>(response)).device
}

test.beforeEach(async ({ page }) => {
    const login = new DeviceHubMockLoginPage(page)
    await login.goto()
    await login.login('iOS E2E', email)
    await expect(page.getByRole('button', { name: 'Logout', exact: true })).toBeVisible()
    await page.goto('/#/devices')
    const response = await page.request.post('/auth/api/v1/mock', { data: { name: 'iOS E2E', email } })
    expect(response.ok()).toBe(true)
    tokens.set(page.request, (await readJson<MockLoginResponse>(response)).jwt)
    await expect.poll(async () => {
        const response = await page.request.get(devicePath, { headers: headers(page.request) })
        if (response.status() === 404) return false
        expect(response.ok()).toBe(true)
        const current = (await readJson<DeviceResponse>(response)).device
        return Boolean(current.present && current.ready && !current.using
            && current.provider?.name && current.channel && (current.display?.width ?? 0) > 0 && (current.display?.height ?? 0) > 0)
    }, { timeout: 120_000, message: 'Simulator did not become available in ReHub' }).toBe(true)
})

test.afterEach(async ({ page }) => {
    // Release only this simulator, using the same authenticated user as the UI.
    if (!tokens.has(page.request)) return
    const current = await page.request.get(devicePath, { headers: headers(page.request) })
    if (current.status() === 404) return
    expect(current.ok()).toBe(true)
    if ((await readJson<DeviceResponse>(current)).device.owner?.email !== email) return
    const response = await page.request.delete(`/api/v1/user/devices/${serial}`, { headers: headers(page.request) })
    expect([200, 404]).toContain(response.status())
})

async function openDevice(page: import('@playwright/test').Page) {
    await page.goto(`/#/control/${serial}`)
    const screen = new DeviceHubDeviceScreenPage(page)
    await expect(screen.deviceCanvas).toBeVisible()
    await expect.poll(async () => (await device(page.request)).owner?.email, { message: 'UI did not acquire the simulator' }).toBe(email)
    await expect.poll(() => countCanvasColors(screen.deviceCanvas), { timeout: 60_000 }).toBeGreaterThan(1)
    return screen
}

test('Simulator is registered as an iOS device and renders live JPEG frames', async ({ page }) => {
    const current = await device(page.request)
    expect(current.platform).toBe('iOS')
    expect(current.serial).toBe(serial)
    expect(current.display?.width).toBeGreaterThan(0)
    expect(current.display?.height).toBeGreaterThan(0)

    let jpegFrames = 0
    page.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
        if (Buffer.isBuffer(payload) && payload[0] === 0xff && payload[1] === 0xd8) jpegFrames++
    }))
    await openDevice(page)
    await expect.poll(() => jpegFrames).toBeGreaterThan(2)
})

test('Home button controls the simulator through ReHub', async ({ page, request }) => {
    const screen = await openDevice(page)
    // Set a deterministic starting screen; the action under test goes through the UI.
    const wda = process.env.IOS_E2E_WDA_URL || 'http://127.0.0.1:18100'
    const status = await request.get(`${wda}/status`)
    expect(status.ok()).toBe(true)
    const {sessionId} = await readJson<{sessionId: string}>(status)
    expect(sessionId).toBeTruthy()
    const activated = await request.post(`${wda}/session/${sessionId}/wda/apps/activate`, {
        data: { bundleId: 'com.apple.Preferences' }
    })
    expect(activated.ok()).toBe(true)
    const activeApp = async () => {
        const response = await request.get(`${wda}/session/${sessionId}/wda/activeAppInfo`)
        expect(response.ok()).toBe(true)
        return (await readJson<{value: {bundleId: string}}>(response)).value.bundleId
    }
    await expect.poll(activeApp).toBe('com.apple.Preferences')
    await screen.homeButton.click()
    await expect.poll(activeApp).toBe('com.apple.springboard')
})

test('Release clears ownership and a new session renders the screen again', async ({ page }) => {
    const screen = await openDevice(page)
    await screen.stopUse()
    await page.getByRole('button', { name: 'OK', exact: true }).click()
    await expect(page.getByRole('combobox', { name: 'Device search' })).toBeVisible()
    await expect.poll(async () => {
        const current = await device(page.request)
        return !current.using && !current.owner
    }).toBe(true)
    await openDevice(page)
})
