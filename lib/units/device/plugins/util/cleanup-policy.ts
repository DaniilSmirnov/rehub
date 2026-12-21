// What else, besides removing installed packages and folders, the device unit does to a device
// once a user releases it

// Never cleared: clearing them breaks the device or the unit's own service
const PROTECTED_PACKAGES = new Set([
    'android',
    'com.android.systemui',
    'com.android.shell',
    'com.android.phone',
    'com.android.providers.settings',
    'jp.co.cyberagent.stf',
])

const PACKAGE_NAME = /^[A-Za-z][\w]*(\.[A-Za-z][\w]*)+$/

// Normalizes the --cleanup-clear-packages values and throws on a name that is not safe to clear
export const checkClearPackages = (packages: string[] = []): string[] =>
    [...new Set(packages.map(pkg => String(pkg).trim()).filter(Boolean))].map(pkg => {
        if (!PACKAGE_NAME.test(pkg)) {
            throw new Error(`Cleanup of "${pkg}" is not allowed: not a package name`)
        }
        if (PROTECTED_PACKAGES.has(pkg)) {
            throw new Error(`Cleanup of system package "${pkg}" is not allowed`)
        }
        return pkg
    })

// Settings a user commonly changes and the next one trips over: font size, animations and
// rotation. Each entry is the argv of one `settings put` call
export const SETTINGS_RESET: string[][] = [
    ['settings', 'put', 'system', 'font_scale', '1.0'],
    ['settings', 'put', 'global', 'window_animation_scale', '1'],
    ['settings', 'put', 'global', 'transition_animation_scale', '1'],
    ['settings', 'put', 'global', 'animator_duration_scale', '1'],
    ['settings', 'put', 'system', 'accelerometer_rotation', '1'],
    ['settings', 'put', 'system', 'user_rotation', '0'],
]

// Counts sessions and says when the device is due a reboot: after every `every`-th one; 0 never
export class RebootSchedule {
    private sessions = 0

    constructor(private readonly every: number) {}

    sessionEnded(): boolean {
        if (!(this.every > 0)) {
            return false
        }
        this.sessions += 1
        if (this.sessions >= this.every) {
            this.sessions = 0
            return true
        }
        return false
    }
}
