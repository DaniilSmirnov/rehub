import { describe, expect, it, vi } from 'vitest'

const get = vi.hoisted(() => vi.fn(async () => ({ data: { devices: [] } })))

vi.mock('@/api/openstf-api/openstf-api-client', () => ({ openstfApiClient: { get } }))
vi.mock('@/config/variables.config', () => ({
  variablesConfig: new Proxy({}, { get: () => ({ openStfApiHostUrl: '', websocketUrl: '' }) }),
}))

import { queries } from './query-key-store'

describe('device queries', () => {
  // Shell commands fail on a device the user does not hold, so the tab lists only those
  it('asks the API for the devices the user holds for the shell tab', async () => {
    await queries.devices.shell.queryFn({} as never)

    expect(get).toHaveBeenCalledWith('/devices', {
      params: expect.objectContaining({ target: 'user', owner: 'me' }),
    })
  })
})
