import {beforeEach, describe, expect, it, vi} from 'vitest'

const {dbapi} = vi.hoisted(() => ({dbapi: {loadDeviceBySerial: vi.fn(), setDeviceQuarantine: vi.fn()}}))
vi.mock('../../../../lib/db/api.js', () => ({default: dbapi}))

import {quarantineDevice, releaseDeviceQuarantine} from '../../../../lib/units/api/controllers/quarantine.js'

const response = () => {
    const res: any = {headersSent: false}
    res.status = vi.fn(() => res)
    res.json = vi.fn(() => res)
    res.setHeader = vi.fn()
    return res
}
const request = (privilege: string, body: any = {}) =>
    ({params: {serial: 's1'}, body, user: {email: 'admin@x', privilege}}) as any

describe('quarantine controller', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        dbapi.loadDeviceBySerial.mockResolvedValue({serial: 's1'})
        dbapi.setDeviceQuarantine.mockResolvedValue({})
    })

    it('lets only an admin change it', async () => {
        const res = response()
        await quarantineDevice(request('user'), res)
        expect(res.status).toHaveBeenCalledWith(403)
        expect(dbapi.setDeviceQuarantine).not.toHaveBeenCalled()
    })

    it('sets a manual quarantine with the reason and the admin', async () => {
        const res = response()
        await quarantineDevice(request('admin', {reason: '  cracked screen '}), res)
        expect(res.status).toHaveBeenCalledWith(200)
        expect(dbapi.setDeviceQuarantine).toHaveBeenCalledWith('s1', {
            reason: 'cracked screen', since: expect.any(Date), manual: true, by: 'admin@x'
        })
    })

    it('lifts it', async () => {
        const res = response()
        await releaseDeviceQuarantine(request('admin'), res)
        expect(dbapi.setDeviceQuarantine).toHaveBeenCalledWith('s1', null)
    })

    it('answers 404 for an unknown device', async () => {
        dbapi.loadDeviceBySerial.mockResolvedValue(null)
        const res = response()
        await quarantineDevice(request('admin'), res)
        expect(res.status).toHaveBeenCalledWith(404)
    })
})
