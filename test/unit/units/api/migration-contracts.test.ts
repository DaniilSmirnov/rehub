import {beforeEach, describe, expect, it, vi} from 'vitest'

vi.mock('../../../../lib/db/models/user/index.js', () => ({default: {loadUser: vi.fn()}}))
vi.mock('../../../../lib/db/models/group/index.js', () => ({default: {createUserGroup: vi.fn()}}))
vi.mock('../../../../lib/db/models/team/index.js', () => ({default: {getTeamById: vi.fn()}}))
import UserModel from '../../../../lib/db/models/user/index.js'
import GroupModel from '../../../../lib/db/models/group/index.js'
import TeamModel from '../../../../lib/db/models/team/index.js'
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
        expect(GroupModel.createUserGroup).not.toHaveBeenCalled()
    })
    it('waits for quota validation and preserves the run URL', async() => {
        let validate!: (user: any) => void
        vi.mocked(UserModel.loadUser).mockReturnValue(new Promise(resolve => {validate = resolve}))
        vi.mocked(GroupModel.createUserGroup).mockResolvedValue({id: 'g1'} as any)
        const pending = create(response())
        expect(GroupModel.createUserGroup).not.toHaveBeenCalled()
        validate({groups: {quotas: {repetitions: 0}}})
        await expect(pending).resolves.toMatchObject({id: 'g1'})
        expect(GroupModel.createUserGroup).toHaveBeenCalledWith(expect.objectContaining({runUrl: 'https://example.com/run/1'}))
    })
    it('sends one response for a missing team', async() => {
        vi.mocked(TeamModel.getTeamById).mockResolvedValue(null)
        const res = response()
        await getTeamById(apiRequest({params: {id: 'missing'}}), res)
        expect(res.status).toHaveBeenCalledWith(404)
        expect(res.json).toHaveBeenCalledTimes(1)
    })
    it('stops a bulk update when its team is absent', async() => {
        vi.mocked(TeamModel.getTeamById).mockResolvedValue(null)
        const res = response()
        await updateTeam(apiRequest({params: {id: 'missing'}, body: {users: ['u']}}), res)
        expect(res.status).toHaveBeenCalledWith(404)
        expect(res.json).toHaveBeenCalledTimes(1)
    })
})
