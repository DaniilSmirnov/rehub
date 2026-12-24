import {expect, test, type APIRequestContext, type Locator, type Page} from '@playwright/test'
import type {FixtureEvent, FixtureState} from './fake-rfb.ts'

const serial = 'vnc-e2e'
const email = 'administrator@fakedomain.com'
const fixtureUrl = process.env.VNC_E2E_FIXTURE_URL || 'http://127.0.0.1:5911'
let bearer: string

const isPointer = (event: FixtureEvent) => event.type === 'pointer'
const isKey = (event: FixtureEvent) => event.type === 'key'

async function fixture(request: APIRequestContext, path = '/state', body?: object): Promise<FixtureState> {
    const response = body === undefined
        ? await request.get(`${fixtureUrl}${path}`)
        : await request.post(`${fixtureUrl}${path}`, {data: body})
    expect(response.ok(), `VNC fixture ${path}: ${response.status()}`).toBe(true)
    return response.json()
}

async function device(request: APIRequestContext) {
    const response = await request.get(`/api/v1/devices/${serial}`, {
        headers: {Authorization: `Bearer ${bearer}`}
    })
    expect(response.ok()).toBe(true)
    return (await response.json()).device
}

async function release(request: APIRequestContext) {
    if (!(await device(request)).owner) return
    const response = await request.delete(`/api/v1/user/devices/${serial}`, {
        headers: {Authorization: `Bearer ${bearer}`}
    })
    expect(response.ok(), `Release failed: ${response.status()}`).toBe(true)
}

async function login(page: Page) {
    await page.goto('/auth')
    await page.getByPlaceholder('Please enter your name').fill('administrator')
    await page.getByPlaceholder('Please enter your email').fill(email)
    await page.locator('#loginButton').click()
    await expect(page.locator('#mainPageHeader')).toBeVisible()
}

async function screen(page: Page) {
    await page.goto(`/#/control/${serial}`)
    const canvas = page.locator('canvas[class*="_canvas_"]')
    await expect(canvas).toBeVisible()
    await expect.poll(() => pixel(canvas, 0.75, 0.5)).toBe('green')
    return canvas
}

async function pixel(canvas: Locator, x: number, y: number) {
    return canvas.evaluate((element: HTMLCanvasElement, point) => {
        // The production renderer owns a WebGL context; sample a 2D copy.
        const copy = document.createElement('canvas')
        copy.width = element.width
        copy.height = element.height
        const context = copy.getContext('2d')!
        context.drawImage(element, 0, 0)
        const rgba = context.getImageData(
            Math.floor(element.width * point.x), Math.floor(element.height * point.y), 1, 1).data
        if (rgba[0] > 150 && rgba[1] < 70 && rgba[2] < 70) return 'red'
        if (rgba[1] > 150 && rgba[0] < 70 && rgba[2] < 70) return 'green'
        if (rgba[2] > 150 && rgba[0] < 70 && rgba[1] < 70) return 'blue'
        return 'other'
    }, {x, y})
}

test.describe('VNC device through the full DeviceHub stack', () => {
    test.beforeAll(async({request}) => {
        const mock = await request.post('/auth/api/v1/mock', {data: {name: 'administrator', email}})
        expect(mock.ok()).toBe(true)
        const {jwt} = await mock.json()
        const token = await request.post('/api/v1/user/accessTokens?title=vnc-e2e', {
            headers: {Authorization: `Bearer ${jwt}`}
        })
        expect(token.ok()).toBe(true)
        bearer = (await token.json()).token.jwt
        await expect.poll(async() => {
            const value = await device(request)
            return value.present && value.ready && !!value.channel
        }).toBe(true)
    })

    test.beforeEach(async({request, page}) => {
        await release(request)
        await expect.poll(async() => (await fixture(request)).active).toBe(0)
        await fixture(request, '/reset', {})
        await login(page)
    })

    test.afterEach(async({request}) => {
        await release(request)
        await expect.poll(async() => (await fixture(request)).active).toBe(0)
    })

    test('registers a generic device and renders full, partial and resized RFB frames', async({page, request}) => {
        const metadata = await device(request)
        expect(metadata.manufacturer).toBe('VNC')
        expect(metadata.platform).toBe('Linux')
        expect(metadata.model).toBe('VNC E2E Desktop')
        expect(metadata.display.url).toContain(':7409')
        const jpegFrames: Buffer[] = []
        page.on('websocket', socket => {
            if (!socket.url().includes(':7409')) return
            socket.on('framereceived', ({payload}) => {
                if (Buffer.isBuffer(payload)) jpegFrames.push(payload)
            })
        })
        const canvas = await screen(page)
        await expect.poll(() => pixel(canvas, 0.2, 0.5)).toBe('red')
        await expect.poll(() => jpegFrames.length).toBeGreaterThan(0)
        expect([...jpegFrames[0].subarray(0, 2)]).toEqual([0xff, 0xd8])
        await expect.poll(async() => {
            const {display} = await device(request)
            return [display.width, display.height]
        }).toEqual([320, 180])
        await fixture(request, '/paint', {x: 0, y: 0, width: 80, height: 80, color: [0, 0, 220]})
        await expect.poll(() => pixel(canvas, 0.1, 0.1)).toBe('blue')
        expect(await pixel(canvas, 0.75, 0.5)).toBe('green')
        await fixture(request, '/resize', {width: 240, height: 320})
        await expect.poll(async() => {
            const {display} = await device(request)
            return [display.width, display.height]
        }).toEqual([240, 320])
        await fixture(request, '/paint', {x: 0, y: 0, width: 240, height: 320, color: [0, 220, 0]})
        await expect.poll(() => pixel(canvas, 0.5, 0.5)).toBe('green')
    })

    test('delivers browser drag, button release and Unicode typing to RFB', async({page, request}) => {
        const canvas = await screen(page)
        const bounds = await canvas.boundingBox()
        expect(bounds).toBeTruthy()
        const box = bounds!
        await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.5)
        await page.mouse.down()
        await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.5, {steps: 5})
        await page.mouse.up()
        await expect.poll(async() => {
            const {events} = await fixture(request)
            return events.filter(isPointer).map(event => event.buttons)
        }).toEqual(expect.arrayContaining([1, 0]))
        const pointers = (await fixture(request)).events.filter(isPointer)
        const down = pointers.find(event => event.buttons === 1)
        const up = pointers.at(-1)
        if (!down || !up) {
            throw new Error('The fixture recorded no press and release')
        }
        expect(down.x).toBeGreaterThan(60)
        expect(down.x).toBeLessThan(100)
        expect(down.y).toBeGreaterThan(70)
        expect(down.y).toBeLessThan(110)
        expect(up.buttons).toBe(0)
        expect(up.x).toBeGreaterThan(210)
        // A click on the screen focuses DeviceHub's real keyboard input.
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5)
        await page.keyboard.insertText('AЯ😀')
        await page.keyboard.press('Backspace')
        await expect.poll(async() => (await fixture(request)).events
            .filter(isKey)
            .filter(event => event.down)
            .map(event => event.code)).toEqual(expect.arrayContaining([65, 0x0100042f, 0x0101f600, 0xff08]))
        await expect.poll(async() => (await fixture(request)).events
            .filter(isKey)
            .filter(event => !event.down)
            .map(event => event.code)).toEqual(expect.arrayContaining([65, 0x0100042f, 0x0101f600, 0xff08]))
    })

    test('shares one RFB connection, revokes it on release and opens a fresh session', async({page, context, request}) => {
        const before = (await fixture(request)).connections
        await screen(page)
        const second = await context.newPage()
        try {
            await screen(second)
            expect((await fixture(request)).active).toBe(1)
            expect((await fixture(request)).connections).toBe(before + 1)
            await page.goto('/')
            expect((await fixture(request)).active).toBe(1)
            await release(request)
            await expect.poll(async() => (await fixture(request)).active).toBe(0)
            await second.goto('/')
            await screen(page)
            await expect.poll(async() => (await fixture(request)).connections).toBe(before + 2)
        }
        finally { await second.close() }
    })

    test('rejects unsigned and non-owner WebSockets before opening VNC', async({page, request}) => {
        const lease = await request.post('/api/v1/user/devices', {
            headers: {Authorization: `Bearer ${bearer}`}, data: {serial}
        })
        expect(lease.ok()).toBe(true)
        const response = await request.post('/auth/api/v1/mock', {data: {name: 'outsider', email: 'vnc-outsider@example.test'}})
        expect(response.ok()).toBe(true)
        const {jwt} = await response.json()
        const url = (await device(request)).display.url
        const before = (await fixture(request)).connections
        for (const protocol of ['access_token.invalid', `access_token.${jwt}`]) {
            const code = await page.evaluate(({url, protocol}) => new Promise<number>((resolve, reject) => {
                const timeout = setTimeout(() => { socket.close(); reject(new Error('Socket did not close')) }, 5000)
                const socket = new WebSocket(url, protocol)
                socket.onclose = event => { clearTimeout(timeout); resolve(event.code) }
                socket.onerror = () => {}
            }), {url, protocol})
            expect(code).toBe(1008)
        }
        expect((await fixture(request)).connections).toBe(before)
        expect((await fixture(request)).active).toBe(0)
    })

    test('recovers the screen after the remote VNC connection drops', async({page, request}) => {
        const canvas = await screen(page)
        const before = (await fixture(request)).connections
        await fixture(request, '/disconnect', {})
        await expect.poll(async() => (await fixture(request)).connections, {timeout: 30_000}).toBeGreaterThan(before)
        await expect.poll(async() => (await fixture(request)).active).toBe(1)
        await expect.poll(() => pixel(canvas, 0.2, 0.5)).toBe('red')
    })
})
