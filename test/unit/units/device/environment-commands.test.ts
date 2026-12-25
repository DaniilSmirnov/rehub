import {describe, expect, it} from 'vitest'
import {
    EnvironmentError,
    looksLikeFailure,
    parseNightMode,
    planEnvironment,
    resetCommands,
} from '../../../../lib/units/device/plugins/util/environment-commands.js'
import {environmentRequest} from '../../../../lib/units/websocket/support/device-command-handlers.js'

describe('environment commands', () => {
    it('sets a time zone and turns the automatic one off', () => {
        expect(planEnvironment({timezone: 'Europe/Moscow'}, 33)).toEqual([{name: 'timezone', commands: [
            ['settings', 'put', 'global', 'auto_time_zone', '0'],
            ['cmd', 'alarm', 'set-timezone', 'Europe/Moscow'],
        ]}])
        expect(planEnvironment({timezone: 'America/Argentina/Buenos_Aires'}, 28)[0].commands[1])
            .toEqual(['service', 'call', 'alarm', '3', 's16', 'America/Argentina/Buenos_Aires'])
        expect(planEnvironment({timezone: 'auto'}, 33)[0].commands).toEqual([['settings', 'put', 'global', 'auto_time_zone', '1']])
    })

    it('mocks the location through test providers on Android 12+', () => {
        const [step] = planEnvironment({latitude: 55.75, longitude: 37.62}, 31)
        expect(step.commands[0]).toEqual(['appops', 'set', 'com.android.shell', 'android:mock_location', 'allow'])
        expect(step.commands).toContainEqual(['cmd', 'location', 'providers', 'set-test-provider-location', 'gps', '--location', '55.75,37.62'])
        expect(() => planEnvironment({latitude: 55, longitude: 37}, 30)).toThrow(/API 31/)
        expect(() => planEnvironment({latitude: 91, longitude: 0}, 33)).toThrow(/Latitude/)
        expect(planEnvironment({clearLocation: true, latitude: 1, longitude: 1}, 33)[0].commands[0])
            .toEqual(['cmd', 'location', 'providers', 'remove-test-provider', 'gps'])
    })

    it('sets the language of one app on Android 13+', () => {
        expect(planEnvironment({appLocalePackage: 'com.example.app', appLocales: 'ru-RU, en'}, 33)[0].commands)
            .toEqual([['cmd', 'locale', 'set-app-locales', 'com.example.app', '--locales', 'ru-RU,en']])
        expect(() => planEnvironment({appLocalePackage: 'com.example.app', appLocales: 'ru'}, 32)).toThrow(/API 33/)
    })

    it('rejects anything that could reach the shell', () => {
        for (const request of [
            {timezone: 'Europe/Moscow; reboot'},
            {nightMode: 'yes && reboot'},
            {appLocalePackage: 'com.x;rm', appLocales: 'en'},
            {appLocalePackage: 'com.x', appLocales: 'en;reboot'},
        ]) {
            expect(() => planEnvironment(request, 34)).toThrow(EnvironmentError)
        }
        expect(() => planEnvironment({}, 34)).toThrow('Nothing to change')
    })

    it('undoes the session changes, back to what the device had', () => {
        const commands = resetCommands(new Set(['timezone', 'nightMode', 'location']),
            {autoTimeZone: '0', timezone: 'Asia/Tokyo', nightMode: 'yes'}, new Set(['com.example.app']), 34)
        expect(commands).toEqual([
            ['settings', 'put', 'global', 'auto_time_zone', '0'],
            ['cmd', 'alarm', 'set-timezone', 'Asia/Tokyo'],
            ['cmd', 'uimode', 'night', 'yes'],
            ['cmd', 'location', 'providers', 'remove-test-provider', 'gps'],
            ['cmd', 'location', 'providers', 'remove-test-provider', 'network'],
            ['appops', 'set', 'com.android.shell', 'android:mock_location', 'default'],
            ['cmd', 'locale', 'set-app-locales', 'com.example.app', '--locales', ''],
        ])
        expect(resetCommands(new Set(['timezone']), {autoTimeZone: '1'}, new Set(), 34))
            .toEqual([['settings', 'put', 'global', 'auto_time_zone', '1']])
    })

    it('reads command output', () => {
        expect(parseNightMode('Night mode: auto\n')).toBe('auto')
        expect(looksLikeFailure('Error: unknown provider gps')).toBe(true)
        expect(looksLikeFailure('')).toBe(false)
    })

    it('takes only known fields from the client, with wire types', () => {
        expect(environmentRequest({latitude: '55.7', longitude: 37, clearLocation: 'yes', timezone: 5, extra: 1}))
            .toEqual({latitude: 55.7, longitude: 37})
    })
})
