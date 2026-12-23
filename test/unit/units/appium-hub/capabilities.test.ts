import {describe, expect, it} from 'vitest'
import {
    appiumSessionBody,
    CapabilitiesError,
    DEFAULT_IDLE_TIMEOUT,
    DEFAULT_TIMEOUT,
    MAX_TIMEOUT,
    mergeCapabilities,
    parseDeviceRequest,
} from '../../../../lib/units/appium-hub/capabilities.js'

describe('mergeCapabilities', () => {
    it('merges alwaysMatch with the first firstMatch entry', () => {
        expect(mergeCapabilities({capabilities: {
            alwaysMatch: {platformName: 'Android'},
            firstMatch: [{'appium:app': '/a.apk'}, {'appium:app': '/b.apk'}],
        }})).toEqual({platformName: 'Android', 'appium:app': '/a.apk'})
    })

    it('rejects a body without W3C capabilities or with a conflict', () => {
        expect(() => mergeCapabilities({desiredCapabilities: {}})).toThrow(CapabilitiesError)
        expect(() => mergeCapabilities({capabilities: {alwaysMatch: {a: 1}, firstMatch: [{a: 2}]}}))
            .toThrow('both alwaysMatch and firstMatch')
    })
})

describe('parseDeviceRequest', () => {
    it('reads the device filters and the rehub capabilities', () => {
        expect(parseDeviceRequest({
            platformName: 'Android',
            'appium:platformVersion': '14',
            'rehub:token': 'tok',
            'rehub:model': 'Pixel 8',
            'rehub:abi': 'arm64-v8a',
            'rehub:sdk': 34,
            'rehub:timeout': 99999,
            'rehub:idleTimeout': 60,
            'rehub:wait': 120,
        })).toEqual({
            token: 'tok',
            platform: 'android',
            udid: undefined,
            model: 'Pixel 8',
            abi: 'arm64-v8a',
            sdk: '34',
            version: '14',
            timeout: MAX_TIMEOUT,
            idleTimeout: 60,
            wait: 120,
        })
    })

    it('uses the defaults and the udid', () => {
        const request = parseDeviceRequest({'appium:udid': 'emulator-5554'})
        expect(request.udid).toBe('emulator-5554')
        expect(request.timeout).toBe(DEFAULT_TIMEOUT)
        expect(request.idleTimeout).toBe(DEFAULT_IDLE_TIMEOUT)
        expect(request.wait).toBeUndefined()
    })

    it('rejects an unknown platform and a bad timeout', () => {
        expect(() => parseDeviceRequest({platformName: 'Windows'})).toThrow(CapabilitiesError)
        expect(() => parseDeviceRequest({'rehub:timeout': 'soon'})).toThrow(CapabilitiesError)
    })
})

describe('appiumSessionBody', () => {
    const connection = {serial: 'S1', adbHost: 'adb', adbPort: 5037, systemPort: 8201}

    it('connects an Android session through the remote ADB url', () => {
        const body = appiumSessionBody(
            {platformName: 'android', 'rehub:token': 'secret', 'appium:udid': 'S1', 'appium:app': '/a.apk'},
            {...connection, platform: 'android', remoteConnectUrl: 'provider:7401'},
        )
        expect(body).toEqual({capabilities: {firstMatch: [{}], alwaysMatch: {
            platformName: 'Android',
            'appium:app': '/a.apk',
            'appium:automationName': 'UiAutomator2',
            'appium:udid': 'provider:7401',
            'appium:remoteAdbHost': 'adb',
            'appium:adbPort': 5037,
            'appium:systemPort': 8201,
        }}})
    })

    it('points an iOS session at the WebDriverAgent of the provider', () => {
        const body = appiumSessionBody(
            {platformName: 'iOS', 'appium:automationName': 'XCUITest'},
            {...connection, platform: 'ios', remoteConnectUrl: 'provider:8100'},
        )
        expect(body.capabilities.alwaysMatch).toMatchObject({
            'appium:udid': 'S1',
            'appium:webDriverAgentUrl': 'http://provider:8100',
        })
    })
})
