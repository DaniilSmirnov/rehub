// Shapes of the ReHub API answers the suites read. Only the fields the tests
// use are listed; the server sends more.

export interface ApiDevice {
    serial: string
    platform?: string
    present?: boolean
    ready?: boolean
    using?: boolean
    channel?: string
    owner?: {email: string} | null
    provider?: {name: string}
    display?: {width: number; height: number}
}

export interface DeviceResponse {
    device: ApiDevice
}

export interface DevicesResponse {
    devices: ApiDevice[]
}

/** POST /auth/api/v1/mock */
export interface MockLoginResponse {
    jwt: string
}

/** POST /api/v1/user/accessTokens */
export interface AccessTokenResponse {
    token: {id: string; title: string; jwt: string}
}

/** Read a JSON body as the shape the test expects from that endpoint. */
export async function readJson<T>(response: {json(): Promise<unknown>}): Promise<T> {
    return await response.json() as T
}
