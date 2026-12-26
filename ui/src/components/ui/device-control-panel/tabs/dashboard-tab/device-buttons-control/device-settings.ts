/**
 * Device settings that a switch can show: how to read the state with a shell command and how to set it.
 * parse returns null when the setting does not apply to the device, e.g. no Google Play services on it
 */
export type DeviceSetting = {
  read: string
  parse: (output: string) => boolean | null
  write: (enabled: boolean) => string
}

const GMS = 'com.google.android.gms'

export const DEVICE_SETTINGS = {
  darkTheme: {
    read: 'cmd uimode night',
    // "Night mode: yes", "Night mode: no" or "Night mode: auto"; auto follows the time of day, so it is not dark for sure
    parse: (output) => {
      const mode = /night mode:\s*(\w+)/i.exec(output)?.[1]?.toLowerCase()

      return mode ? mode === 'yes' : null
    },
    write: (enabled) => `cmd uimode night ${enabled ? 'yes' : 'no'}`,
  },
  // "Don't keep activities" in the developer options
  dka: {
    read: 'settings get global always_finish_activities',
    parse: (output) => output.trim() === '1',
    write: (enabled) => `settings put global always_finish_activities ${enabled ? 1 : 0}`,
  },
  googleServices: {
    read: `if pm path ${GMS} >/dev/null 2>&1; then if pm list packages -d | grep -qx package:${GMS}; then echo disabled; else echo enabled; fi; else echo missing; fi`,
    parse: (output) => {
      const state = output.trim()

      if (state === 'enabled') return true

      if (state === 'disabled') return false

      return null
    },
    write: (enabled) => (enabled ? `pm enable ${GMS}; pm enable-user ${GMS}` : `pm disable-user ${GMS}`),
  },
} satisfies Record<string, DeviceSetting>

export type DeviceSettingId = keyof typeof DEVICE_SETTINGS
