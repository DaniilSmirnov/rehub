import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('i18next', () => ({ t: (key: string) => key }))
vi.mock('@/services/group-service', () => ({ ['GroupService']: class {} }))

import { DeviceDisconnection } from './device-disconnection'
import { globalToast } from './global-toast'

import type { GroupService } from '@/services/group-service'

const disconnection = (kick: () => Promise<unknown>) => new DeviceDisconnection({ kick } as unknown as GroupService)

describe('releasing a device', () => {
  afterEach(() => globalToast.setMessage(''))

  it('reports success and shows nothing when the device is released', async () => {
    await expect(disconnection(async () => ({})).stopUsingDevice('s1')).resolves.toBe(true)
    expect(globalToast.message).toBe('')
  })

  it('shows why when the device is held by another user', async () => {
    const refused = disconnection(async () => {
      throw new Error('Failed to complete transaction', { cause: 'not_owner' })
    })

    await expect(refused.stopUsingDevice('s1')).resolves.toBe(false)
    expect(globalToast.message).toBe(
      'This device is held by another user. Only that user or an administrator can release it'
    )
  })

  it('shows a general error for other failures', async () => {
    const failed = disconnection(async () => {
      throw new Error('Transaction aborted', { cause: 'Transaction timed out' })
    })

    await expect(failed.stopUsingDevice('s1')).resolves.toBe(false)
    expect(globalToast.message).toBe('Could not release the device')
  })
})
