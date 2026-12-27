import { makeAutoObservable } from 'mobx'
import { inject, injectable } from 'inversify'
import { t } from 'i18next'

import { GroupService } from '@/services/group-service'

import { globalToast } from '@/store/global-toast'
import { CONTAINER_IDS } from '@/config/inversify/container-ids'

@injectable()
export class DeviceDisconnection {
  constructor(@inject(CONTAINER_IDS.groupService) private groupService: GroupService) {
    makeAutoObservable(this)
  }

  /* Releases the device and returns whether it worked; a refusal is shown in a toast */
  async stopUsingDevice(serial: string): Promise<boolean> {
    try {
      await this.groupService.kick(serial)

      return true
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined

      globalToast.setMessage(
        cause === 'not_owner'
          ? t('This device is held by another user. Only that user or an administrator can release it')
          : t('Could not release the device')
      )

      return false
    }
  }
}
