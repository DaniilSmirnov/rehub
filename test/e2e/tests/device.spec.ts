import { expect, test } from '@playwright/test'
import {DeviceHubDevicePage} from '../pageObjects/controlPage/devicePage'
import { freeDevice, isDeviceInUse, useDevice } from '../helpers/devicesHelper'
import { DeviceHubModalPage } from '../pageObjects/common/errorModal'
import { DeviceHubRemoteConnectCard } from '../pageObjects/controlPage/dashboard/remoteConnectCard'
import { isTcpPortOpen } from '../helpers/utils/net'

const deviceSerial = 'emulator-5554'

test.describe('Device control tests', () => {

    test.beforeEach('Use device by direct link', async ({ page }) => {
        const devicePage = new DeviceHubDevicePage(page, deviceSerial)
        await devicePage.gotoDevice(deviceSerial)
        await devicePage.isPageDisplayed()
    })

    test.afterEach('Free device after test (via api)', async() => {
        await freeDevice(deviceSerial)
    })

    test('Device screen changing when swiping', async ({ page }) => {
        const devicePage = new DeviceHubDevicePage(page, deviceSerial)
        await devicePage.deviceScreen.waitForFirstFrame()
        const firstScreen = await devicePage.deviceScreen.getDeviceScreen()
        await devicePage.deviceScreen.swipeOnDeviceScreen()
        await expect.poll(() => devicePage.deviceScreen.getDeviceScreen(), { timeout: 15000 }).not.toBe(firstScreen)
    })

    test('Free device by button', async ({ page }) => {
        const devicePage = new DeviceHubDevicePage(page, deviceSerial)
        expect(await isDeviceInUse(deviceSerial)).toBeTruthy()
        const deviceHubMainPage = await devicePage.stopUse()
        await deviceHubMainPage.isPageDisplayed()
        expect(await isDeviceInUse(deviceSerial)).toBeFalsy()
    })

    test('Device remote connect', async ({ page }) => {
        const remoteConnectCard = new DeviceHubRemoteConnectCard(page)
        await remoteConnectCard.isPageDisplayed()
        const adbLink = await remoteConnectCard.getAdbLink()
        const adbHostAndPort = adbLink.split('adb connect')[1].split(':')
        const isOpen = await isTcpPortOpen(adbHostAndPort[0].trim(), adbHostAndPort[1].trim())
        expect(isOpen).toBe(true)
    })

})


test.describe('Device already used tests', () => {
    // The device is taken by the admin: give it back, or the next tests find it busy
    test.afterEach('Free device after test (via api)', async() => {
        await freeDevice(deviceSerial)
    })

    test('Try to use already used device by direct url', async ({ page }) => {
        await useDevice(deviceSerial)
        const modalHeader = 'Device was disconnected'
        const modalDescription = 'Unauthorized'
        await new DeviceHubDevicePage(page, deviceSerial).gotoDevice(deviceSerial)
        await new DeviceHubModalPage(page, modalHeader, modalDescription).isModalDisplayed()
    })
})
