import {afterEach, describe, expect, it, vi} from 'vitest'
const state = vi.hoisted(() => ({list: vi.fn(() => [] as any[]), watch: vi.fn(), stop: vi.fn(), run: vi.fn()}))
vi.mock('usb-hotplug', () => ({default: {listDevices: state.list, watchDevices: state.watch, stopWatching: state.stop}}))
vi.mock('../../../../lib/units/ios-device/support/go-ios.js', () => ({listDevicesArgs: () => ['list'], runGoIos: state.run,
    parseDeviceList: (devices: string[]) => devices}))
import IOSObserver from '../../../../lib/units/ios-provider/IOSObserver.js'
let observer: IOSObserver
afterEach(() => {observer?.stop(); vi.restoreAllMocks(); vi.useRealTimers(); vi.clearAllMocks()})
describe('iOS rediscovery', () => {
    it('refreshes physical devices and simulators without duplicate attach events', async() => {
        state.list.mockReturnValue([{serialNumber: '123456781234567890123456', interfaces: [], vendorId: 1452}])
        observer = new IOSObserver()
        vi.spyOn(observer, 'getXCRunSimctlDevices').mockResolvedValue(['sim'])
        const attached = vi.fn(), detached = vi.fn()
        observer.on('attached', attached).on('detached', detached)
        await observer.refresh()
        await observer.refresh()
        expect(attached).toHaveBeenCalledTimes(2)
        expect(observer.hasDevice('12345678-1234567890123456')).toBe(true)
        expect(observer.hasDevice('sim')).toBe(true)
        state.list.mockReturnValue([])
        await observer.refresh()
        expect(detached).toHaveBeenCalledWith('12345678-1234567890123456', false)
    })
    it('coalesces overlapping discovery requests and preserves devices on go-ios failure', async() => {
        observer = new IOSObserver('ios')
        state.run.mockResolvedValueOnce(['iphone'])
        await observer.refresh()
        let reject!: (err: Error) => void
        state.run.mockImplementationOnce(() => new Promise((_resolve, fail) => {reject = fail}))
        const first = observer.refresh(), second = observer.refresh()
        expect(first).toBe(second)
        reject(new Error('usbmux unavailable'))
        await expect(first).rejects.toThrow('usbmux unavailable')
        expect(observer.hasDevice('iphone')).toBe(true)
    })
    it('does not publish late discovery results or reschedule after stop', async() => {
        vi.useFakeTimers()
        observer = new IOSObserver('ios')
        let finish!: (value: string[]) => void
        state.run.mockImplementationOnce(() => new Promise(resolve => {finish = resolve}))
        const attached = vi.fn()
        observer.on('attached', attached)
        observer.listen()
        observer.stop()
        finish(['late-device'])
        await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
        await vi.advanceTimersByTimeAsync(5000)
        expect(attached).not.toHaveBeenCalled()
        expect(vi.getTimerCount()).toBe(0)
    })
})
