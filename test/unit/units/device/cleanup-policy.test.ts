import {describe, expect, it} from 'vitest'
import {checkClearPackages, RebootSchedule, SETTINGS_RESET} from '../../../../lib/units/device/plugins/util/cleanup-policy.js'
import {deviceArgs} from '../../../../lib/cli/provider/index.js'
import {partial} from '../../support/partial.js'

describe('cleanup policy', () => {
    it('accepts package names and drops duplicates', () => {
        expect(checkClearPackages(['com.android.chrome', ' com.android.chrome ', 'org.mozilla.firefox']))
            .toEqual(['com.android.chrome', 'org.mozilla.firefox'])
        expect(checkClearPackages()).toEqual([])
    })

    it('refuses system packages and anything that is not a package name', () => {
        expect(() => checkClearPackages(['com.android.systemui'])).toThrow(/system package/)
        expect(() => checkClearPackages(['jp.co.cyberagent.stf'])).toThrow(/system package/)
        expect(() => checkClearPackages(['chrome; reboot'])).toThrow(/not a package name/)
        expect(() => checkClearPackages(['android'])).toThrow(/not a package name/)
    })

    it('resets only settings values, one setting per call', () => {
        for (const command of SETTINGS_RESET) {
            expect(command.slice(0, 2)).toEqual(['settings', 'put'])
            expect(command).toHaveLength(5)
        }
    })

    it('reboots after every n-th session', () => {
        const schedule = new RebootSchedule(3)
        expect([1, 2, 3, 4, 5, 6].map(() => schedule.sessionEnded())).toEqual([false, false, true, false, false, true])
        const never = new RebootSchedule(0)
        expect([1, 2, 3].map(() => never.sessionEnded())).toEqual([false, false, false])
    })

    it('passes the new cleanup options from the provider to each device', () => {
        const args = deviceArgs(partial<Parameters<typeof deviceArgs>[0]>({
            cleanup: true, cleanupResetSettings: true, cleanupRebootEvery: 5,
            cleanupFolder: ['/sdcard/Download'], cleanupClearPackages: ['com.android.chrome'],
            vncInitialSize: [600, 800], silentAllowedEmail: [],
        }), 'R58', [7400, 7401], 'tcp://processor:7160')
        const flag = (name: string) => args[args.indexOf(name) + 1]
        expect(flag('--cleanup-reset-settings')).toBe(true)
        expect(flag('--cleanup-reboot-every')).toBe(5)
        expect(args.slice(-4)).toEqual(['--cleanup-folder', '/sdcard/Download', '--cleanup-clear-packages', 'com.android.chrome'])
    })
})
