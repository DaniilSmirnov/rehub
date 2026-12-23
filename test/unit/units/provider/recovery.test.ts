import {afterEach, describe, expect, it, vi} from 'vitest'
import ADBObserver from '../../../../lib/units/provider/ADBObserver.js'

// Exercise the health-check recovery policy independently of ADB transport timing.
describe('device recovery policy', () => {
    afterEach(() => {
        ADBObserver.instance?.destroy()
        vi.restoreAllMocks()
    })

    function setup(type = 'device', serial = '10.0.0.5:5555') {
        const observer = new ADBObserver()
        const internal = observer as any
        const device = {serial, type, isStuck: true, reconnect: vi.fn().mockResolvedValue(false)}
        internal.devices.set(serial, device)
        internal.shouldContinuePolling = true
        return {observer, internal, device}
    }

    it('retries a stuck device with capped backoff and emits diagnostic details', async() => {
        const {observer, internal, device} = setup()
        let now = 100_000
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const events = vi.fn()
        observer.on('recovery', events)
        await internal.performHealthChecks()
        expect(device.reconnect).toHaveBeenCalledTimes(1)
        expect(events).toHaveBeenLastCalledWith(device, {attempt: 1, ok: false, nextRetryAt: 130_000})
        await internal.performHealthChecks()
        expect(device.reconnect).toHaveBeenCalledTimes(1)
        now = 130_000
        await internal.performHealthChecks()
        expect(events).toHaveBeenLastCalledWith(device, {attempt: 2, ok: false, nextRetryAt: 190_000})
        for (let attempt = 3; attempt <= 8; attempt++) {
            now = internal.recoveryAttempts.get(device.serial).nextRetryAt
            await internal.performHealthChecks()
        }
        expect(internal.recoveryAttempts.get(device.serial).nextRetryAt - now).toBe(300_000)
    })

    it('retries offline wireless devices and clears backoff after success', async() => {
        const {internal, device} = setup('offline')
        device.reconnect.mockResolvedValue(true)
        await internal.performHealthChecks()
        expect(device.reconnect).toHaveBeenCalledOnce()
        expect(internal.recoveryAttempts.size).toBe(0)
    })

    it.each(['unauthorized', 'recovery', 'bootloader', 'sideload'])('leaves %s devices alone', async(type) => {
        const {internal, device} = setup(type)
        device.isStuck = false
        await internal.performHealthChecks()
        expect(device.reconnect).not.toHaveBeenCalled()
    })

    it('does not reconnect busy or externally managed devices', async() => {
        const {observer, internal, device} = setup()
        observer.setBusy(device.serial, true)
        await internal.performHealthChecks()
        observer.setBusy(device.serial, false)
        observer.setAutoReconnect(device.serial, false)
        await internal.performHealthChecks()
        expect(device.reconnect).not.toHaveBeenCalled()
    })

    it('does not send transport commands to offline USB devices', async() => {
        const {internal, device} = setup('offline', 'usb-serial')
        await internal.performHealthChecks()
        expect(device.reconnect).not.toHaveBeenCalled()
    })
})
