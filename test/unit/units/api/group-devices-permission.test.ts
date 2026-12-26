import {beforeEach, describe, expect, it, vi} from 'vitest'

const {GroupModel, UserModel} = vi.hoisted(() => ({
    GroupModel: {getUserGroup: vi.fn(), addGroupDevices: vi.fn(), getGroups: vi.fn()},
    UserModel: {loadUser: vi.fn()}
}))
vi.mock('../../../../lib/db/models/group/index.js', () => ({default: GroupModel}))
vi.mock('../../../../lib/db/models/user/index.js', () => ({default: UserModel}))
vi.mock('../../../../lib/db/models/all/index.js', () => ({default: {}}))
vi.mock('../../../../lib/db/models/device/index.js', () => ({default: {}}))

import {addGroupDevices} from '../../../../lib/units/api/controllers/groups.js'

const response = () => {
    const res: any = {headersSent: false}
    res.status = vi.fn(() => res)
    res.json = vi.fn(() => res)
    res.setHeader = vi.fn()
    return res
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('addGroupDevices', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        GroupModel.getUserGroup.mockResolvedValue({
            id: 'g1', class: 'once', owner: {email: 'owner@x', name: 'Owner'}, moderators: [],
            users: ['owner@x', 'member@x'], devices: [], dates: [{start: new Date(), stop: new Date()}]
        })
        UserModel.loadUser.mockResolvedValue({email: 'owner@x', privilege: 'user', groups: {subscribed: ['g1']}})
    })

    // It used to re-run the request as the group owner
    it('refuses a plain member instead of acting as the group owner', async() => {
        const res = response()
        const req: any = {
            params: {id: 'g1'}, query: {}, body: {serials: 'S1'},
            user: {email: 'member@x', privilege: 'user', groups: {subscribed: ['g1']}}
        }
        addGroupDevices(req, res)
        await flush()
        await flush()
        expect(res.status).toHaveBeenCalledWith(403)
        expect(UserModel.loadUser).not.toHaveBeenCalled()
        expect(GroupModel.addGroupDevices).not.toHaveBeenCalled()
        expect(req.user.email).toBe('member@x')
    })
})
