import {beforeEach, describe, expect, it, vi} from 'vitest'

vi.mock('../../../../lib/db/api.js', () => ({
    default: {
        lockDeviceByCurrent: vi.fn(),
        unlockDevice: vi.fn(),
        insertUserAdbKey: vi.fn(),
        loadDevice: vi.fn()
    }
}))

// lockutil talks to the model directly
vi.mock('../../../../lib/db/models/all/index.js', () => ({
    default: {unlockDevice: vi.fn(async() => undefined), lockUser: vi.fn(), unlockUser: vi.fn(async() => undefined)}
}))

import dbapi from '../../../../lib/db/api.js'
import {addAdbPublicKey, addUserDevice, deleteUserDeviceBySerial} from '../../../../lib/units/api/controllers/user.js'
import {GroupMessage, UngroupMessage} from '../../../../lib/wire/wire.js'
import type {DeviceDocument, UserDocument} from '../../../../lib/db/documents.js'
import type {ApiRequest} from '../../../../lib/units/api/types.js'
import type {Response} from 'express'
import type {WithId} from 'mongodb'
import {partial, type DeepPartial} from '../../support/partial.js'

const request = (req: DeepPartial<ApiRequest>) => partial<ApiRequest>(req)

const response = () => {
    const res = {status: vi.fn(), json: vi.fn(), setHeader: vi.fn()}
    res.status.mockReturnValue(res)
    return Object.assign(partial<Response>(res), res)
}

describe('POST /user/devices', () => {
    beforeEach(() => {
        vi.mocked(dbapi.lockDeviceByCurrent).mockResolvedValue({
            locked: false,
            matchedCount: 1,
            modifiedCount: 1,
            changes: [{new_val: partial<DeviceDocument>({serial: '099643733J004550', present: true, ready: true, using: false, owner: null, provider: {name: 'p1'}})}]
        })
    })

    // A user who never added an ADB key has no `adbKeys` at all
    it('takes a device for a user without ADB keys', async() => {
        const runTransaction = vi.fn().mockResolvedValue({success: true})
        const req = request({
            body: {serial: '099643733J004550', timeout: 900000},
            user: {email: 'u@x', name: 'u', group: 'g', groups: {subscribed: []}},
            options: {txmanager: {runTransaction}}
        })
        const res = response()

        await addUserDevice(req, res)

        expect(res.json).toHaveBeenCalledWith({success: true, description: 'Device successfully added'})
        expect(runTransaction).toHaveBeenCalledWith('p1', '099643733J004550', GroupMessage,
            expect.objectContaining({timeout: 900000, keys: []}))
    })

    // The body parser leaves an empty body on every request: the serial of
    // POST /user/devices/{serial} and POST /users/{email}/devices/{serial} is in the path
    it('takes the device named in the path when the body is empty', async() => {
        const runTransaction = vi.fn().mockResolvedValue({success: true})
        const req = request({
            body: {},
            params: {serial: '099643733J004550'},
            query: {timeout: 60000},
            user: {email: 'u@x', name: 'u', group: 'g', groups: {subscribed: []}},
            options: {txmanager: {runTransaction}}
        })
        const res = response()

        await addUserDevice(req, res)

        expect(dbapi.lockDeviceByCurrent).toHaveBeenCalledWith([], '099643733J004550')
        expect(res.json).toHaveBeenCalledWith({success: true, description: 'Device successfully added'})
        expect(runTransaction).toHaveBeenCalledWith('p1', '099643733J004550', GroupMessage,
            expect.objectContaining({timeout: 60000}))
    })
})

describe('POST /user/adbPublicKeys', () => {
    it('answers 400 to a malformed key and stores nothing', async() => {
        const res = response()
        await addAdbPublicKey(request({body: {publickey: 'not a key'}, user: {email: 'u@x'}}), res)

        expect(res.status).toHaveBeenCalledWith(400)
        expect(dbapi.insertUserAdbKey).not.toHaveBeenCalled()
    })
})

describe('DELETE /user/devices/:serial', () => {
    const user: DeepPartial<UserDocument> = {email: 'u@x', name: 'u', group: 'g', groups: {subscribed: []}}

    beforeEach(() => {
        vi.mocked(dbapi.loadDevice).mockResolvedValue(partial<WithId<DeviceDocument>>({
            serial: 's1', present: true, ready: true, using: true, provider: {name: 'p1'},
            owner: {email: 'u@x', name: 'u', group: 'g'}
        }))
    })

    it('answers once the device is released', async() => {
        const runTransaction = vi.fn().mockResolvedValue({success: true})
        const res = response()

        await deleteUserDeviceBySerial(request({params: {serial: 's1'}, user, options: {txmanager: {runTransaction}}}), res)

        expect(runTransaction).toHaveBeenCalledWith('p1', 's1', UngroupMessage, expect.anything())
        expect(res.json).toHaveBeenCalledWith({success: true, description: 'Device successfully removed'})
    })

    // Releasing the devices of a deleted group: the response belongs to the group request
    it('leaves the response alone when called internally', async() => {
        const res = response()

        const released = await deleteUserDeviceBySerial(request({
            isInternal: true, serial: 's1', user, options: {txmanager: {runTransaction: vi.fn().mockResolvedValue({success: true})}}
        }), res)

        expect(released).toBe(true)
        expect(res.json).not.toHaveBeenCalled()
        expect(res.status).not.toHaveBeenCalled()
    })

    it('answers 504 with the reason when the device does not respond', async() => {
        const res = response()

        await deleteUserDeviceBySerial(request({
            params: {serial: 's1'}, user,
            options: {txmanager: {runTransaction: vi.fn().mockRejectedValue(new Error('Timeout when running transaction'))}}
        }), res)

        expect(res.status).toHaveBeenCalledWith(504)
    })
})
