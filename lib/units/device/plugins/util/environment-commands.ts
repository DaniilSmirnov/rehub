// Shell commands that emulate an environment on an Android device: time zone, dark mode, location
// and the language of one app. Each step is a list of argv arrays; values are checked here so
// that nothing a user types reaches the shell unchecked.

export interface EnvironmentRequest {
    timezone?: string
    nightMode?: string
    latitude?: number
    longitude?: number
    clearLocation?: boolean
    appLocalePackage?: string
    appLocales?: string
}

export interface EnvironmentStep {
    name: 'timezone' | 'nightMode' | 'location' | 'appLocale'
    commands: string[][]
}

export class EnvironmentError extends Error {}

const TIMEZONE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/
const PACKAGE_NAME = /^[A-Za-z][\w]*(\.[A-Za-z][\w]*)+$/
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/
const NIGHT_MODES = new Set(['yes', 'no', 'auto'])
// Test providers that apps read most: GPS and network. Apps that only use the fused provider of
// Google Play services may ignore them
export const LOCATION_PROVIDERS = ['gps', 'network']

const requireSdk = (sdk: number, min: number, what: string) => {
    if (sdk < min) {
        throw new EnvironmentError(`${what} needs Android API ${min} or newer, this device has ${sdk}`)
    }
}

export function timezoneCommands(timezone: string, sdk: number): string[][] {
    if (timezone === 'auto') {
        return [['settings', 'put', 'global', 'auto_time_zone', '1']]
    }
    if (!TIMEZONE.test(timezone)) {
        throw new EnvironmentError(`"${timezone}" is not a time zone id like Europe/Moscow`)
    }
    return [
        ['settings', 'put', 'global', 'auto_time_zone', '0'],
        sdk >= 30 ? ['cmd', 'alarm', 'set-timezone', timezone] : ['service', 'call', 'alarm', '3', 's16', timezone],
    ]
}

export function nightModeCommands(mode: string, sdk: number): string[][] {
    if (!NIGHT_MODES.has(mode)) {
        throw new EnvironmentError(`Dark mode must be yes, no or auto, not "${mode}"`)
    }
    requireSdk(sdk, 29, 'Dark mode')
    return [['cmd', 'uimode', 'night', mode]]
}

export function setLocationCommands(latitude: number, longitude: number, sdk: number): string[][] {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
        || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
        throw new EnvironmentError('Latitude must be from -90 to 90 and longitude from -180 to 180')
    }
    requireSdk(sdk, 31, 'Location emulation')
    const location = `${latitude},${longitude}`
    return [
        ['appops', 'set', 'com.android.shell', 'android:mock_location', 'allow'],
        ...LOCATION_PROVIDERS.flatMap(provider => [
            ['cmd', 'location', 'providers', 'add-test-provider', provider],
            ['cmd', 'location', 'providers', 'set-test-provider-enabled', provider, 'true'],
            ['cmd', 'location', 'providers', 'set-test-provider-location', provider, '--location', location],
        ]),
    ]
}

export function clearLocationCommands(): string[][] {
    return [
        ...LOCATION_PROVIDERS.map(provider => ['cmd', 'location', 'providers', 'remove-test-provider', provider]),
        ['appops', 'set', 'com.android.shell', 'android:mock_location', 'default'],
    ]
}

export function appLocaleCommands(pkg: string, locales: string, sdk: number): string[][] {
    if (!PACKAGE_NAME.test(pkg)) {
        throw new EnvironmentError(`"${pkg}" is not a package name`)
    }
    const tags = locales.split(',').map(tag => tag.trim()).filter(Boolean)
    for (const tag of tags) {
        if (!LOCALE.test(tag)) {
            throw new EnvironmentError(`"${tag}" is not a language tag like ru-RU`)
        }
    }
    requireSdk(sdk, 33, 'App language')
    return [['cmd', 'locale', 'set-app-locales', pkg, '--locales', tags.join(',')]]
}

/** Checks the whole request first, so that a bad field changes nothing. */
export function planEnvironment(request: EnvironmentRequest, sdk: number): EnvironmentStep[] {
    const steps: EnvironmentStep[] = []
    if (request.timezone) {
        steps.push({name: 'timezone', commands: timezoneCommands(request.timezone, sdk)})
    }
    if (request.nightMode) {
        steps.push({name: 'nightMode', commands: nightModeCommands(request.nightMode, sdk)})
    }
    if (request.clearLocation) {
        steps.push({name: 'location', commands: clearLocationCommands()})
    }
    else if (request.latitude !== undefined || request.longitude !== undefined) {
        steps.push({
            name: 'location',
            commands: setLocationCommands(Number(request.latitude), Number(request.longitude), sdk),
        })
    }
    if (request.appLocalePackage) {
        steps.push({name: 'appLocale', commands: appLocaleCommands(request.appLocalePackage, request.appLocales ?? '', sdk)})
    }
    if (!steps.length) {
        throw new EnvironmentError('Nothing to change')
    }
    return steps
}

/** What the device had before the session changed it. */
export interface EnvironmentOriginal {
    autoTimeZone?: string
    timezone?: string
    nightMode?: string
}

// `cmd uimode night` prints "Night mode: yes"
export const parseNightMode = (output: string): string | undefined =>
    /Night mode:\s*(yes|no|auto)/.exec(output)?.[1]

/** What to run when the session ends, to undo each kind of change made during it. */
export function resetCommands(
    changed: Set<EnvironmentStep['name']>,
    original: EnvironmentOriginal,
    appLocalePackages: Set<string>,
    sdk: number
): string[][] {
    const commands: string[][] = []
    if (changed.has('timezone')) {
        if (original.autoTimeZone === '0' && original.timezone && TIMEZONE.test(original.timezone)) {
            commands.push(...timezoneCommands(original.timezone, sdk))
        }
        else {
            commands.push(...timezoneCommands('auto', sdk))
        }
    }
    if (changed.has('nightMode') && sdk >= 29) {
        commands.push(...nightModeCommands(original.nightMode ?? 'no', sdk))
    }
    if (changed.has('location')) {
        commands.push(...clearLocationCommands())
    }
    if (sdk >= 33) {
        for (const pkg of appLocalePackages) {
            commands.push(...appLocaleCommands(pkg, '', sdk))
        }
    }
    return commands
}

// `cmd` reports most failures on stdout with exit code 0
export const looksLikeFailure = (output: string): boolean =>
    /^(Error|Exception|Unknown command|java\.lang\.|Security exception)|Exception:/m.test(output.trim())
