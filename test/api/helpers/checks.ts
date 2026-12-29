import {expect} from '@playwright/test'
import type {Schemas} from './types.ts'

/** What an openapi-fetch call resolves to */
export interface ApiResult<D = unknown, E = unknown> {
    data?: D
    error?: E
    response: Response
}

const describe = (result: ApiResult) =>
    `${result.response.status} ${JSON.stringify(result.data ?? result.error)}`

/** The call answered `status` with success: true (and `description`); returns the body */
export function expectSuccess<D, E>(result: ApiResult<D, E>, status = 200, description?: string): NonNullable<D> {
    expect(result.response.status, describe(result)).toBe(status)
    expect(result.data, describe(result)).toBeDefined()
    const data = result.data as NonNullable<D>
    expect(data as object, describe(result)).toMatchObject({success: true})
    if (description !== undefined) {
        expect((data as {description?: string}).description).toBe(description)
    }
    return data
}

/** The call answered `status` with success: false (and `description`); returns the body */
export function expectFailure(result: ApiResult, status: number, description?: string): Record<string, unknown> {
    expect(result.response.status, describe(result)).toBe(status)
    expect(result.data, describe(result)).toBeUndefined()
    const error = result.error as Record<string, unknown>
    expect(error, describe(result)).toMatchObject({success: false})
    if (description !== undefined) {
        expect(error.description).toBe(description)
    }
    return error
}

/** The call was rejected before reaching its handler (auth): `status` with `{message}` */
export function expectRejected(result: ApiResult, status: number, message?: string | RegExp) {
    expect(result.response.status, describe(result)).toBe(status)
    const error = result.error as {message?: string}
    if (message !== undefined) {
        if (typeof message === 'string') {
            expect(error.message).toBe(message)
        }
        else {
            expect(error.message).toMatch(message)
        }
    }
}

/** The request failed the spec's validation: 400 with one error per bad field */
export function expectValidationError(result: ApiResult, path: string, message: string) {
    expect(result.response.status, describe(result)).toBe(400)
    expect(result.error, describe(result)).toEqual([expect.objectContaining({path, message})])
}

type Device = Schemas['Device'] & Record<string, unknown>

/** A device made by `stf generate-fake-device fake-device-type`, published whole and free */
export function expectFakeDevice(raw: object) {
    const device = raw as Device
    expect(Object.keys(device)).toHaveLength(34)
    expect(device).toMatchObject({
        present: true,
        provider: {name: 'FAKE/1', channel: '*fake'},
        owner: null,
        status: 3,
        bookedBefore: 0,
        ready: true,
        reverseForwards: [],
        remoteConnect: false,
        remoteConnectUrl: null,
        usage: null,
        logs_enabled: false,
        group: {
            name: 'Common',
            owner: {email: 'administrator@fakedomain.com', name: 'administrator'},
            class: 'bookable',
            repetitions: 0,
            originName: 'Common',
            lock: false,
        },
        abi: 'armeabi-v7a',
        cpuPlatform: 'msm8996',
        display: {
            density: 3, fps: 60, height: 1920, id: 0, rotation: 0, secure: true,
            url: '/404.jpg', width: 1080, xdpi: 442, ydpi: 439,
        },
        macAddress: '123abc',
        manufacturer: 'Foo Electronics',
        marketName: 'Bar F9+',
        model: 'fake-device-type',
        openGLESVersion: '3.1',
        operator: 'Loss Networks',
        phone: {
            iccid: '1234567890123456789', imei: '123456789012345', imsi: '123456789012345',
            network: 'LTE', phoneNumber: '0000000000',
        },
        platform: 'Android',
        product: 'fake-device-type',
        ram: 0,
        version: '4.1.2',
        using: false,
    })
    expect(device.serial).toContain('fake-')
    expect(Object.keys(device.provider as object)).toHaveLength(2)
    expect(Object.keys(device.display as object)).toHaveLength(10)
    expect(Object.keys(device.phone as object)).toHaveLength(5)
    // runUrl is there too when the stack sets one
    expect(Object.keys(device.group as object).length).toBeGreaterThanOrEqual(9)
    const group = device.group as Record<string, unknown> & {lifeTime: {start?: string; stop?: string}}
    expect(group.origin).toBe(group.id)
    expect(group.lifeTime.start).toBeTruthy()
    expect(group.lifeTime.stop).toBeTruthy()
    for (const field of ['_id', 'presenceChangedAt', 'statusChangedAt', 'createdAt', 'sdk']) {
        expect(device[field], field).toBeTruthy()
    }
}

/** The fields asked for with SELECTED_FIELDS: duplicates and unknown ones dropped */
export const SELECTED_FIELDS = 'present,present,status,serial,group.owner.name,using,somefields'

export function expectSelectedFields(raw: object) {
    const device = raw as Device
    expect(Object.keys(device).sort()).toEqual(['group', 'present', 'serial', 'status', 'using'])
    expect(device).toMatchObject({
        present: true,
        status: 3,
        group: {owner: {name: 'administrator'}},
        using: false,
    })
    expect(Object.keys(device.group as object)).toEqual(['owner'])
    expect(device.serial).toContain('fake-')
}

/** Fields that do not exist: nothing is left */
export const INVALID_FIELDS = 'wrong,111,!@!$!$, ,'

export function expectNoFields(raw: object) {
    expect(raw).toEqual({})
}
