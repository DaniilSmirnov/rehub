import { describe, expect, it } from 'vitest'

import { matchesDeviceQuickFilter } from './matches-device-quick-filter.util'

import type { ListDevice } from '@/types/list-device.type'

const device = (fields: Partial<ListDevice>): ListDevice =>
  ({ serial: 'serial', present: true, ready: true, status: 3, using: false, ...fields }) as ListDevice

describe('matchesDeviceQuickFilter util', () => {
  it('all matches every device', () => {
    expect(matchesDeviceQuickFilter(device({ present: false }), 'all')).toBe(true)
  })

  it('mine matches only the devices in use by the current user', () => {
    expect(matchesDeviceQuickFilter(device({ using: true }), 'mine')).toBe(true)
    expect(matchesDeviceQuickFilter(device({ using: false }), 'mine')).toBe(false)
  })

  it('available does not match an absent device', () => {
    expect(matchesDeviceQuickFilter(device({ present: false }), 'available')).toBe(false)
  })
})
