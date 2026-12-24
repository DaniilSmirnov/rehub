import type {DeviceDescription, IosBackend} from '../units/ios-device/support/go-ios.js'

/** Options shared by syrup device plugins; a plugin validates the fields it needs. */
export interface DeviceOptions {
    adbHost?: string
    adbPort?: number
    serial: string
    provider: string
    groupTimeout: number
    heartbeatInterval?: number
    silent?: boolean
    publicIp: string
    connectPort?: number
    connectUrl?: string
    connectUrlPattern?: string
    storageUrl: string
    endpoints: {processor: string[]}
    silentAllowedEmail?: string[]
    hideHeader?: boolean
    groupId?: string
    cleanup?: boolean
    cleanupFolder?: string[]
    cleanupDisableBluetooth?: boolean
    cleanupBluetoothBonds?: boolean
    // Packages whose data is cleared when the device is released
    cleanupClearPackages?: string[]
    cleanupResetSettings?: boolean
    // Reboot after this many sessions; 0 never
    cleanupRebootEvery?: number
    // An emulator is reset to its snapshot when it is released
    emulatorResetOnRelease?: boolean
    urlWithoutAdbPort?: boolean
    screenReset?: boolean
    muteMaster?: string
    deviceCode?: string
    screenPort?: number
    screenGrabber?: string
    screenFrameRate?: number
    needScrcpy?: boolean
    scrcpyBitRate?: number
    screenJpegQuality?: number
    secret?: string
    deviceName?: string
    bootCompleteTimeout?: number
    iosBackend?: IosBackend
    isSimulator?: boolean
    goIosPath?: string
    deviceInfo?: DeviceDescription & {screenSize?: {width: number; height: number}}
    mjpegPort?: number
    screenWsUrlPattern?: string
    wdaHost?: string
    wdaPort?: number
    esp32Path?: string | null
    host: string
    port?: number
    pingFrequency?: number
    appInspectPort?: number
    updWsUrlPattern?: string
    publicPort?: number
    deviceUrl?: string
    vncPort?: number
    deviceType?: string
    vncMaxFps?: number
    deviceOs?: string
    screenPingInterval?: number
}

export function requireOption<T extends object, Key extends keyof T>(options: T, key: Key): NonNullable<T[Key]> {
    const value = options[key]
    if (value === undefined || value === null) {throw new Error(`Missing device option: ${String(key)}`)}
    return value
}

export function requireOptions<T extends object, Keys extends keyof T>(options: T, keys: readonly Keys[]): asserts options is T & {
    [Key in Keys]-?: NonNullable<T[Key]>
} {
    for (const key of keys) {requireOption(options, key)}
}
