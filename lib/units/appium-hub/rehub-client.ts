import {isRecord} from '../../util/validation.js'
import type {DeviceRequest} from './capabilities.js'

// Takes and releases devices through the rehub REST API, with the user's own token, so that
// the hub can do nothing the user could not.

export interface Lease {
    serial: string
    platform: 'android' | 'ios'
    remoteConnectUrl: string
    /** The autotests group the device was taken through; absent when it was asked for by udid */
    groupId?: string
}

export class RehubError extends Error {
    constructor(message: string, readonly status: number) {
        super(message)
    }
}

type Fetch = typeof fetch
type Json = Record<string, unknown>

const record = (value: unknown): Json => isRecord(value) ? value : {}
const string = (value: unknown): string | undefined => typeof value === 'string' && value ? value : undefined

const platformOf = (device: Json): 'android' | 'ios' =>
    device.ios || String(device.platform).toLowerCase() === 'ios' ? 'ios' : 'android'

export class RehubClient {
    private readonly apiUrl: string

    constructor(apiUrl: string, private readonly fetchImpl: Fetch = fetch) {
        this.apiUrl = apiUrl.replace(/\/+$/, '')
    }

    private async call(token: string, method: string, path: string, body?: unknown): Promise<Json> {
        const response = await this.fetchImpl(`${this.apiUrl}${path}`, {
            method,
            headers: {
                authorization: `Bearer ${token}`,
                ...(body === undefined ? {} : {'content-type': 'application/json'}),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
        })
        let json: Json = {}
        try {
            json = record(await response.json())
        }
        catch {
            // Not JSON: the status says enough
        }
        if (!response.ok || json.success === false) {
            throw new RehubError(string(json.description) || `rehub answered HTTP ${response.status}`, response.status)
        }
        return json
    }

    async acquire(token: string, request: DeviceRequest, run: string): Promise<Lease> {
        let serial = request.udid
        let groupId: string | undefined
        let device: Json | undefined
        if (!serial) {
            const query = new URLSearchParams({
                amount: '1',
                need_amount: 'true',
                timeout: String(request.timeout),
                run,
            })
            for (const key of ['abi', 'model', 'sdk', 'version'] as const) {
                if (request[key]) {
                    query.set(key, request[key]!)
                }
            }
            if (request.platform) {
                query.set('type', request.platform)
            }
            if (request.wait !== undefined) {
                query.set('wait', String(request.wait))
            }
            const result = await this.call(token, 'GET', `/autotests?${query}`)
            const group = record(result.group)
            groupId = string(group.id)
            device = Array.isArray(group.devices) ? record(group.devices[0]) : {}
            serial = string(device.serial)
            if (!serial) {
                await this.releaseGroup(token, groupId)
                throw new RehubError('No free device matches the capabilities', 404)
            }
        }
        try {
            if (!device) {
                device = record((await this.call(token, 'GET', `/devices/${encodeURIComponent(serial)}`)).device)
            }
            const used = await this.call(token, 'POST', '/autotests/useDevice', {serial})
            const remoteConnectUrl = string(used.remoteConnectUrl)
            if (!remoteConnectUrl) {
                throw new RehubError('The device gave no remote connection', 502)
            }
            return {serial, platform: platformOf(device), remoteConnectUrl, groupId}
        }
        catch (err) {
            await this.releaseGroup(token, groupId)
            throw err
        }
    }

    async release(token: string, lease: Lease): Promise<void> {
        await this.call(token, 'DELETE', `/user/devices/${encodeURIComponent(lease.serial)}`).catch(() => {})
        await this.releaseGroup(token, lease.groupId)
    }

    private async releaseGroup(token: string, groupId?: string): Promise<void> {
        if (groupId) {
            await this.call(token, 'DELETE', `/autotests?group=${encodeURIComponent(groupId)}`).catch(() => {})
        }
    }
}
