import { expect, Locator, Page } from '@playwright/test'
import { DeviceHubContentCard } from '../../common/contentCard'

export class DeviceHubRemoteConnectCard {
    readonly page: Page
    readonly contentCard: DeviceHubContentCard
    readonly adbLink: Locator

    constructor(page: Page) {
        this.page = page
        this.contentCard = new DeviceHubContentCard(this.page, 'remoteDebug')
        this.adbLink = page.getByText('adb connect')
    }

    async isPageDisplayed() {
        await this.contentCard.isPageDisplayed()
        await expect(this.adbLink).toBeVisible()
    }

    async getAdbLink() {
        const adbLink = await this.adbLink.textContent()
        if (adbLink !== null) {
            return adbLink
        }
        else {
            throw new Error('No adb link found')
        }
    }

}
