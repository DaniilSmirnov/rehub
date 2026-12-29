import { DeviceState } from '@/types/enums/device-state.enum'

import { getDeviceState } from './get-device-state.util'
import { isDeviceUsable } from './is-device-usable.util'

import type { ListDevice } from '@/types/list-device.type'

export type DeviceQuickFilter = 'all' | 'available' | 'busy' | 'mine'

/** The quick filters of the devices page; each matches the devices its statistic tile counts */
export const matchesDeviceQuickFilter = (device: ListDevice, filter: DeviceQuickFilter): boolean => {
  switch (filter) {
    case 'available':
      return isDeviceUsable({
        present: device.present,
        status: device.status,
        ready: device.ready,
        using: device.using,
        hasOwner: !!device.owner,
      })
    case 'busy':
      return [DeviceState.BUSY, DeviceState.AUTOMATED].includes(getDeviceState(device))
    case 'mine':
      return !!device.using
    default:
      return true
  }
}
