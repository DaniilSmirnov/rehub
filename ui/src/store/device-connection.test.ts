import 'reflect-metadata'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/services/group-service', () => ({ ['GroupService']: class {} }))
vi.mock('@/services/settings-service/settings-service', () => ({ ['SettingsService']: class {} }))
vi.mock('@/store/device-control-store', () => ({ ['DeviceControlStore']: class {} }))
vi.mock('@/store/device-by-serial-store', () => ({ ['DeviceBySerialStore']: class {} }))
vi.mock('@/store/auth-store', () => ({ authStore: { jwt: 'owner-jwt' } }))
vi.mock('@/store/device-error-modal-store', () => ({ deviceErrorModalStore: { setError: vi.fn() } }))

import { authStore } from '@/store/auth-store'
import { deviceErrorModalStore } from '@/store/device-error-modal-store'

import { DeviceConnection } from './device-connection'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })

  return { promise, resolve }
}

const setup = (silent = false, manufacturer = 'Google') => {
  const acquired = deferred()
  const session = { silent, start: vi.fn(() => acquired.promise) }
  const device = { channel: 'channel', group: { id: 'g1' }, manufacturer, ready: true }
  const store = { fetch: vi.fn(async () => device), session }
  const group = { invite: vi.fn(() => acquired.promise) }
  const settings = { updateLastUsedDevice: vi.fn() }
  const controls = {
    startRemoteConnect: vi.fn(async () => ({ donePromise: Promise.resolve({ data: 'localhost:7401' }) })),
  }
  const service = new DeviceConnection('s1', group as never, settings as never, controls as never, store as never)

  return { service, acquired, session, group, settings, controls }
}

beforeEach(() => vi.clearAllMocks())

describe('DeviceConnection acquisition order', () => {
  it.each([false, true])('waits for ownership before starting remote connect (silent: %s)', async (silent) => {
    const h = setup(silent)
    const using = h.service.useDevice()

    await vi.waitFor(() => expect(silent ? h.session.start : h.group.invite).toHaveBeenCalledTimes(1))
    expect(h.controls.startRemoteConnect).not.toHaveBeenCalled()
    h.acquired.resolve()
    await using
    await vi.waitFor(() => expect(h.service.debugCommand).toBe('adb connect localhost:7401'))
    expect(h.controls.startRemoteConnect).toHaveBeenCalledTimes(1)
    expect(h.settings.updateLastUsedDevice).toHaveBeenCalledTimes(silent ? 0 : 1)
  })

  it('does not start remote connect when acquiring the device fails', async () => {
    const h = setup()
    h.group.invite.mockRejectedValueOnce(new Error('device_in_use'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    try {
      await h.service.useDevice()
      expect(h.controls.startRemoteConnect).not.toHaveBeenCalled()
      expect(h.settings.updateLastUsedDevice).not.toHaveBeenCalled()
      expect(deviceErrorModalStore.setError).toHaveBeenCalled()
    } finally {
      log.mockRestore()
    }
  })

  it.each([false, true])('includes owner credentials in the WDA command (silent: %s)', async (silent) => {
    const h = setup(silent, 'Apple')
    h.acquired.resolve()
    await h.service.useDevice()
    await vi.waitFor(() =>
      expect(h.service.debugCommand).toBe(
        `curl -H 'Authorization: Bearer ${authStore.jwt}' 'http://localhost:7401/status'`
      )
    )
  })
})
