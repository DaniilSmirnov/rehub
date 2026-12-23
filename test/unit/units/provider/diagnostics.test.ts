import {describe, expect, it} from 'vitest'
import {DeviceDiagnostics} from '../../../../lib/units/provider/diagnostics.js'

describe('provider diagnostics history', () => {
    it('retains the last failure reason after recovery and clears the retry deadline', () => {
        const history = new DeviceDiagnostics()
        history.record('usb', 'waiting', 'ADB offline', 'offline', 1000)
        history.record('usb', 'ready', 'Worker is ready')
        expect(history.get('usb')).toMatchObject({reason: 'offline', status: 'ready', nextRetryAt: null})
        expect(history.get('usb')?.history).toHaveLength(2)
    })
    it('bounds device count and event history', () => {
        const history = new DeviceDiagnostics()
        for (let i = 0; i < 60; i++) {history.record('usb', 'waiting', `attempt ${i}`)}
        expect(history.get('usb')?.history).toHaveLength(50)
        expect(history.get('usb')?.history[0].detail).toBe('attempt 10')
        for (let i = 0; i < 1000; i++) {history.record(String(i), 'ready', 'ready')}
        expect(history.get('usb')).toBeUndefined()
        expect(history.get('999')).toBeDefined()
    })
})
