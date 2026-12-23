import {beforeEach, describe, expect, it, vi} from 'vitest'

vi.mock('../../../../lib/db/api.js', () => ({default: {
    loadUser: vi.fn(), createUserGroup: vi.fn(), getTeamById: vi.fn()
}}))
import dbapi from '../../../../lib/db/api.js'
import {createGroupFunc} from '../../../../lib/units/api/controllers/groups.js'
import {getTeamById, updateTeam} from '../../../../lib/units/api/controllers/teams.js'
import {apiRequest, apiResponse} from '../../support/api.js'

const response = () => apiResponse({
    headersSent: false, setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn()
})
const start = new Date('2027-01-01'), stop = new Date('2027-01-02')
const create = (res: ReturnType<typeof response>, from = start, until = stop) => createGroupFunc(
    res, 'once', 'owner@example.com', 0, 'Run', 'Owner', 'user', false,
    [{start: from, stop: until}], from, until, 0, 'ready', 'https://example.com/run/1'
)

describe('migrated API contracts', () => {
    beforeEach(() => vi.resetAllMocks())
    it('does not create a group after rejecting an invalid schedule', async() => {
        const res = response()
        await expect(create(res, stop, start)).resolves.toBe(false)
        expect(res.status).toHaveBeenCalledWith(400)
        expect(dbapi.createUserGroup).not.toHaveBeenCalled()
    })
    it('waits for quota validation and preserves the run URL', async() => {
        let validate!: (user: any) => void
        vi.mocked(dbapi.loadUser).mockReturnValue(new Promise(resolve => {validate = resolve}))
        vi.mocked(dbapi.createUserGroup).mockResolvedValue({id: 'g1'} as any)
        const pending = create(response())
        expect(dbapi.createUserGroup).not.toHaveBeenCalled()
        validate({groups: {quotas: {repetitions: 0}}})
        await expect(pending).resolves.toMatchObject({id: 'g1'})
        expect(dbapi.createUserGroup).toHaveBeenCalledWith(expect.objectContaining({runUrl: 'https://example.com/run/1'}))
    })
    it('sends one response for a missing team', async() => {
        vi.mocked(dbapi.getTeamById).mockResolvedValue(null)
        const res = response()
        await getTeamById(apiRequest({params: {id: 'missing'}}), res)
        expect(res.status).toHaveBeenCalledWith(404)
        expect(res.json).toHaveBeenCalledTimes(1)
    })
    it('stops a bulk update when its team is absent', async() => {
        vi.mocked(dbapi.getTeamById).mockResolvedValue(null)
        const res = response()
        await updateTeam(apiRequest({params: {id: 'missing'}, body: {users: ['u']}}), res)
        expect(res.status).toHaveBeenCalledWith(404)
        expect(res.json).toHaveBeenCalledTimes(1)
    })
})
