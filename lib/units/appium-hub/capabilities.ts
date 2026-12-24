// W3C capabilities as an Appium client sends them, and the rehub ones among them.
// A client asks for a device by the usual Appium capabilities plus a few `rehub:` ones; the
// hub strips the `rehub:` ones and adds the connection to the device it took before it
// passes the request on to Appium.

export type Capabilities = Record<string, unknown>

export interface DeviceRequest {
    token?: string
    platform?: 'android' | 'ios'
    udid?: string
    model?: string
    abi?: string
    sdk?: string
    version?: string
    /** How long the device stays taken, in seconds */
    timeout: number
    /** A session with no command for this long is ended, in seconds */
    idleTimeout: number
    /** How long to wait in the queue for a free device, in seconds */
    wait?: number
}

export const DEFAULT_TIMEOUT = 60 * 60
export const MAX_TIMEOUT = 3 * 60 * 60
export const DEFAULT_IDLE_TIMEOUT = 5 * 60

export class CapabilitiesError extends Error {}

const VENDOR = 'rehub:'

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string | undefined => {
    if (typeof value === 'number') {
        return String(value)
    }
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

const seconds = (value: unknown, fallback: number, max: number): number => {
    if (value === undefined || value === null) {
        return fallback
    }
    const number = Number(value)
    if (!Number.isFinite(number) || number <= 0) {
        throw new CapabilitiesError(`Expected a positive number of seconds, got ${JSON.stringify(value)}`)
    }
    return Math.min(Math.round(number), max)
}

/** Merges alwaysMatch with the first firstMatch entry, the one the hub picks */
export function mergeCapabilities(body: unknown): Capabilities {
    const capabilities = isObject(body) ? body.capabilities : undefined
    if (!isObject(capabilities)) {
        throw new CapabilitiesError('Expected W3C capabilities: {"capabilities": {"alwaysMatch": {...}}}')
    }
    const alwaysMatch = capabilities.alwaysMatch ?? {}
    const firstMatch = capabilities.firstMatch ?? [{}]
    if (!isObject(alwaysMatch) || !Array.isArray(firstMatch) || !firstMatch.every(isObject)) {
        throw new CapabilitiesError('alwaysMatch must be an object and firstMatch an array of objects')
    }
    const first = (firstMatch[0] ?? {}) as Capabilities
    for (const key of Object.keys(first)) {
        if (key in alwaysMatch) {
            throw new CapabilitiesError(`Capability ${key} is in both alwaysMatch and firstMatch`)
        }
    }
    return {...alwaysMatch, ...first}
}

export function parseDeviceRequest(caps: Capabilities): DeviceRequest {
    const platformName = text(caps.platformName)?.toLowerCase()
    if (platformName && platformName !== 'android' && platformName !== 'ios') {
        throw new CapabilitiesError(`platformName must be Android or iOS, got ${platformName}`)
    }
    return {
        token: text(caps[`${VENDOR}token`]),
        platform: platformName as DeviceRequest['platform'],
        udid: text(caps['appium:udid']),
        model: text(caps[`${VENDOR}model`]),
        abi: text(caps[`${VENDOR}abi`]),
        sdk: text(caps[`${VENDOR}sdk`]),
        version: text(caps['appium:platformVersion']),
        timeout: seconds(caps[`${VENDOR}timeout`], DEFAULT_TIMEOUT, MAX_TIMEOUT),
        idleTimeout: seconds(caps[`${VENDOR}idleTimeout`], DEFAULT_IDLE_TIMEOUT, MAX_TIMEOUT),
        wait: caps[`${VENDOR}wait`] === undefined ? undefined : seconds(caps[`${VENDOR}wait`], 0, 3600),
    }
}

export interface Connection {
    platform: 'android' | 'ios'
    serial: string
    remoteConnectUrl: string
    adbHost: string
    adbPort: number
    systemPort: number
}

/** The new-session body for Appium: the rehub capabilities out, the device connection in */
export function appiumSessionBody(caps: Capabilities, connection: Connection) {
    const alwaysMatch: Capabilities = {}
    for (const [key, value] of Object.entries(caps)) {
        if (!key.startsWith(VENDOR)) {
            alwaysMatch[key] = value
        }
    }
    if (connection.platform === 'android') {
        alwaysMatch.platformName = 'Android'
        alwaysMatch['appium:automationName'] ??= 'UiAutomator2'
        // The device is reached over its remote ADB connection, through the hub's ADB server
        alwaysMatch['appium:udid'] = connection.remoteConnectUrl
        alwaysMatch['appium:remoteAdbHost'] = connection.adbHost
        alwaysMatch['appium:adbPort'] = connection.adbPort
        alwaysMatch['appium:systemPort'] = connection.systemPort
    }
    else {
        alwaysMatch.platformName = 'iOS'
        alwaysMatch['appium:automationName'] ??= 'XCUITest'
        alwaysMatch['appium:udid'] = connection.serial
        // WebDriverAgent already runs on the provider: Appium uses it instead of building its own
        alwaysMatch['appium:webDriverAgentUrl'] = /^https?:\/\//.test(connection.remoteConnectUrl) ?
            connection.remoteConnectUrl :
            `http://${connection.remoteConnectUrl}`
    }
    return {capabilities: {alwaysMatch, firstMatch: [{}]}}
}
