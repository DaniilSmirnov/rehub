import {beforeEach, describe, expect, it, vi} from 'vitest'

const {dbapi, groups} = vi.hoisted(() => ({
    dbapi: {countBookableDevicesWithFilters: vi.fn(), addAdminsToGroup: vi.fn()},
    groups: {createGroupFunc: vi.fn(), addGroupDevices: vi.fn()},
}))
vi.mock('../../../../lib/db/api.js', () => ({default: dbapi}))
vi.mock('../../../../lib/units/api/controllers/groups.js', () => ({default: groups}))

import {autotestQueue, captureDevices, getAutotestQueue} from '../../../../lib/units/api/controllers/autotests.js'

const response = () => {
    const res: any = {headersSent: false}
    res.status = vi.fn(() => res)
    res.json = vi.fn(() => res)
    res.setHeader = vi.fn()
    return res
}
const request = (query: Record<string, unknown>, email = 'a@x', privilege = 'user') => ({
    query: {amount: '2', need_amount: 'true', run: 'r1', timeout: '60', ...query},
    user: {email, name: email, privilege, groups: {subscribed: ['g']}},
}) as any

describe('GET /autotests with wait', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        groups.createGroupFunc.mockResolvedValue(false)
    })

    it('rejects a wait out of range', async () => {
        const res = response()
        await captureDevices(request({wait: '7200'}), res)
        expect(res.status).toHaveBeenCalledWith(400)
        expect(groups.createGroupFunc).not.toHaveBeenCalled()
    })

    it('does not wait by default', async () => {
        await captureDevices(request({}), response())
        expect(dbapi.countBookableDevicesWithFilters).not.toHaveBeenCalled()
        expect(groups.createGroupFunc).toHaveBeenCalled()
    })

    it('waits for enough devices with the run filters, then captures', async () => {
        dbapi.countBookableDevicesWithFilters.mockResolvedValue(2)
        await captureDevices(request({wait: '30', model: 'Pixel 8'}), response())
        expect(dbapi.countBookableDevicesWithFilters).toHaveBeenCalledWith(['g'], {model: 'Pixel 8'})
        expect(groups.createGroupFunc).toHaveBeenCalled()
    })

    it('lists the queue, hiding other users from non-admins', async () => {
        dbapi.countBookableDevicesWithFilters.mockResolvedValue(0)
        const waiting = captureDevices(request({wait: '1'}, 'other@x'), response())
        const res = response()
        getAutotestQueue(request({}), res)
        expect(res.json.mock.calls[0][0].queue).toEqual([
            expect.objectContaining({position: 1, amount: 2, needAmount: true, email: undefined, run: undefined}),
        ])
        const resAdmin = response()
        getAutotestQueue(request({}, 'admin@x', 'admin'), resAdmin)
        expect(resAdmin.json.mock.calls[0][0].queue[0]).toMatchObject({email: 'other@x', run: 'r1'})
        await waiting
        expect(autotestQueue.size).toBe(0)
    }, 10_000)
})
