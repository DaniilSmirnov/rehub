/** The ReHub instance under test, without /api/v1 */
export const baseUrl = (process.env.API_BASE_URL || 'http://localhost:7100').replace(/\/+$/, '')

export const ADMIN_EMAIL = process.env.STF_ADMIN_EMAIL || 'administrator@fakedomain.com'
export const ADMIN_NAME = process.env.STF_ADMIN_NAME || 'administrator'

/** The secret service users are created with (SECRET of the stack, `stf local`'s default otherwise) */
export const SERVICE_USER_SECRET = process.env.SECRET || 'kute kittykat'

/** The admin's session JWT, which global-setup.ts gets from the mock auth unit */
export function adminToken(): string {
    const token = process.env.API_ADMIN_TOKEN
    if (!token) {
        throw new Error('API_ADMIN_TOKEN is not set: run the suites through playwright.config.ts')
    }
    return token
}

/** The `stf fake-device` that answers device commands, and its provider */
export const LIVE_DEVICE_SERIAL = process.env.API_LIVE_DEVICE_SERIAL || 'fake-live'
/** A silent `stf fake-device` (--silent --silent-allowed-email the admin) */
export const SILENT_DEVICE_SERIAL = process.env.API_SILENT_DEVICE_SERIAL || 'fake-silent'
export const FAKE_PROVIDER = process.env.API_FAKE_PROVIDER || 'fake-provider'
