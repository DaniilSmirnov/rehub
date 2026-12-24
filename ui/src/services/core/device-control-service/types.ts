export type TouchDownArgs = {
  seq: number
  contact: number
  x: number
  y: number
  pressure: number
}

export type TouchMoveIosArgs = {
  x: number
  y: number
  pX: number
  pY: number
  pressure: number
  contact: number
  seq: number
}

export type TouchMoveArgs = {
  seq: number
  contact: number
  x: number
  y: number
  pressure: number
}

/** Only the fields that are set change; every change is undone when the device is released. */
export type DeviceEnvironmentRequest = {
  timezone?: string
  nightMode?: 'yes' | 'no' | 'auto'
  latitude?: number
  longitude?: number
  clearLocation?: boolean
  appLocalePackage?: string
  appLocales?: string
}

export type ScreenRecordingResult = {
  files: { href: string; name: string }[]
}
