import {PassThrough} from 'node:stream'
import {beforeEach, describe, expect, it, vi} from 'vitest'

vi.mock('../../../../../lib/units/device/support/adb.js', () => ({default: {consume() {}}}))
vi.mock('../../../../../lib/units/base-device/support/router.js', () => ({default: {consume() {}}}))
vi.mock('../../../../../lib/units/base-device/support/transport.js', () => ({default: {consume() {}}}))
vi.mock('../../../../../lib/units/base-device/support/storage.js', () => ({default: {consume() {}}}))
vi.mock('../../../../../lib/units/device/resources/minicap.js', () => ({default: {consume() {}}}))
vi.mock('../../../../../lib/units/device/plugins/util/display.js', () => ({default: {consume() {}}}))

const capture = (await import('../../../../../lib/units/device/plugins/screen/capture.js')).default

const ended = () => {
    const stream = new PassThrough()
    stream.end()
    return stream
}

let device: any
let storage: any
let minicap: any

const setup = () => {
    const adb = {getDevice: () => device}
    const router = {on: vi.fn()}
    const transport = {send: vi.fn()}
    const display = {properties: {width: 1080, height: 1920, rotation: 0}}
    return capture.invoke({serial: 's1'}, adb, router, transport, storage, minicap, display) as {capture: (jwt: string) => Promise<any>}
}

beforeEach(() => {
    device = {
        shell: vi.fn(async() => ended()),
        stat: vi.fn(async() => ({size: 123})),
        pull: vi.fn(async() => ended())
    }
    storage = {store: vi.fn(async() => ({href: '/s/image/1'}))}
    minicap = {run: vi.fn(async() => ended())}
})

describe('screen capture', () => {
    it('takes a PNG with screencap and uploads it with the user JWT', async() => {
        const plugin = setup()
        await expect(plugin.capture('jwt')).resolves.toEqual({href: '/s/image/1'})

        expect(device.shell.mock.calls[0][0].slice(0, 2)).toEqual(['screencap', '-p'])
        expect(minicap.run).not.toHaveBeenCalled()
        expect(storage.store).toHaveBeenCalledWith('image', expect.anything(), expect.objectContaining({
            contentType: 'image/png',
            knownLength: 123,
            jwt: 'jwt'
        }))
        // The temporary file is removed from the device
        expect(device.shell.mock.calls.at(-1)[0].slice(0, 2)).toEqual(['rm', '-f'])
    })

    it('falls back to minicap when screencap gives nothing', async() => {
        device.stat
            .mockResolvedValueOnce({size: 0})
            .mockResolvedValueOnce({size: 50})
        const plugin = setup()
        await plugin.capture('jwt')

        expect(minicap.run).toHaveBeenCalledWith('minicap-apk', expect.stringContaining('-P 1080x1920@1080x1920/0 -s >'))
        expect(storage.store).toHaveBeenCalledTimes(1)
        expect(storage.store.mock.calls[0][2]).toMatchObject({contentType: 'image/jpeg', jwt: 'jwt'})
    })
})
