import {describe, expect, it, vi} from 'vitest'

vi.mock('../../../../lib/db/api.js', () => ({
    default: {loadDevices: vi.fn(), loadDevicesByOrigin: vi.fn(), loadBookableDevices: vi.fn(), loadStandardDevices: vi.fn()}
}))

import dbapi from '../../../../lib/db/api.js'
import {getDevices} from '../../../../lib/units/api/controllers/devices.js'
import {deviceListFilter} from '../../../../lib/units/api/device-list-filter.js'
import type {ApiQuery, ApiRequest} from '../../../../lib/units/api/types.js'
import {partial} from '../../support/partial.js'
import type {Response} from 'express'

const filterOf = (query: ApiQuery) =>
    deviceListFilter(partial<Pick<ApiRequest, 'query' | 'user'>>({query, user: {email: 'me@x'}}))

describe('GET /devices filters', () => {
    it('has no filter when the request names none', () => {
        expect(filterOf({})).toBeNull()
        expect(filterOf({target: 'origin', fields: 'serial'})).toBeNull()
    })

    it('narrows the list down to one serial or a list of them', () => {
        expect(filterOf({serial: 'a'})).toEqual({serial: 'a'})
        expect(filterOf({serial: 'a, b,,c'})).toEqual({serial: {$in: ['a', 'b', 'c']}})
    })

    it('treats a device that never reported its state as not present and not ready', () => {
        expect(filterOf({present: true})).toEqual({present: true})
        expect(filterOf({present: 'false'})).toEqual({present: {$ne: true}})
        expect(filterOf({ready: false})).toEqual({ready: {$ne: true}})
    })

    // A disconnected device is listed with no owner, so it is free for the filter too
    it('matches the owner by email, the caller by me and free devices by none', () => {
        expect(filterOf({owner: 'u@x'})).toEqual({'owner.email': 'u@x', present: true})
        expect(filterOf({owner: 'me'})).toEqual({'owner.email': 'me@x', present: true})
        expect(filterOf({owner: 'none'})).toEqual({$or: [{owner: null}, {present: {$ne: true}}]})
    })

    it('matches a group by the current group and by the origin group', () => {
        expect(filterOf({group: 'g1'})).toEqual({$or: [{'group.id': 'g1'}, {'group.origin': 'g1'}]})
    })

    it('requires every filter to match', () => {
        expect(filterOf({present: true, ready: true})).toEqual({$and: [{present: true}, {ready: true}]})
    })

    it('rejects a bad value with 400', () => {
        for (const query of [{serial: ' , '}, {present: 'yes'}, {owner: ' '}, {group: ''}]) {
            expect(() => filterOf(query)).toThrow(expect.objectContaining({status: 400}))
        }
    })
})

describe('GET /devices', () => {
    const response = () => {
        const res = {status: vi.fn(), json: vi.fn(), setHeader: vi.fn(), headersSent: false}
        res.status.mockReturnValue(res)
        return Object.assign(partial<Response>(res), res)
    }
    const request = (query: ApiQuery) => partial<ApiRequest>({
        query, headers: {}, user: {email: 'me@x', groups: {subscribed: ['root']}}
    })

    it('hands the filter to the loader of the target', async() => {
        vi.mocked(dbapi.loadDevicesByOrigin).mockResolvedValue([])
        const res = response()

        getDevices(request({target: 'origin', owner: 'me', fields: 'serial'}), res)
        await vi.waitFor(() => expect(res.json).toHaveBeenCalled())

        expect(dbapi.loadDevicesByOrigin).toHaveBeenCalledWith(['root'], {_id: 0, serial: 1}, {'owner.email': 'me@x', present: true})
    })

    it('answers 400 to a bad filter without loading devices', () => {
        const res = response()

        getDevices(request({serial: ','}), res)

        expect(res.status).toHaveBeenCalledWith(400)
        expect(dbapi.loadDevices).not.toHaveBeenCalled()
    })
})
