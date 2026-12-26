import { describe, expect, it } from 'vitest'

import { DEVICE_SETTINGS } from './device-settings'

describe('DEVICE_SETTINGS', () => {
  it('reads the night mode', () => {
    expect(DEVICE_SETTINGS.darkTheme.parse('Night mode: yes\n')).toBe(true)
    expect(DEVICE_SETTINGS.darkTheme.parse('Night mode: no')).toBe(false)
    expect(DEVICE_SETTINGS.darkTheme.parse('Night mode: auto')).toBe(false)
    expect(DEVICE_SETTINGS.darkTheme.parse('cmd: Unknown command')).toBeNull()
    expect(DEVICE_SETTINGS.darkTheme.write(true)).toBe('cmd uimode night yes')
  })

  it('reads "don\'t keep activities"', () => {
    expect(DEVICE_SETTINGS.dka.parse('1\n')).toBe(true)
    expect(DEVICE_SETTINGS.dka.parse('0')).toBe(false)
    expect(DEVICE_SETTINGS.dka.parse('null')).toBe(false)
    expect(DEVICE_SETTINGS.dka.write(false)).toBe('settings put global always_finish_activities 0')
  })

  it('reads Google Play services, and leaves them out on a device without them', () => {
    expect(DEVICE_SETTINGS.googleServices.parse('enabled\n')).toBe(true)
    expect(DEVICE_SETTINGS.googleServices.parse('disabled')).toBe(false)
    expect(DEVICE_SETTINGS.googleServices.parse('missing')).toBeNull()
    expect(DEVICE_SETTINGS.googleServices.write(false)).toBe('pm disable-user com.google.android.gms')
  })
})
