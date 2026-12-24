import {expect, it, vi} from 'vitest'
vi.mock('../../../lib/db/index.js', () => ({default: {connect: vi.fn()}}))
vi.mock('../../../lib/db/models/user/index.js', () => ({default: {
    createUser: vi.fn().mockResolvedValue({insertedId: 'u1'}), grantAdmin: vi.fn()
}}))
vi.mock('../../../lib/db/models/all/index.js', () => ({default: {
    saveUserAccessToken: vi.fn().mockResolvedValue({})
}}))
import AllModel from '../../../lib/db/models/all/index.js'
import {generate} from '../../../lib/util/serviceuser.js'
import {decode} from '../../../lib/util/jwtutil.js'

it('uses the persisted token id as the service JWT revocation id', async() => {
    const user = await generate('service@example.com', 'Service', false, 'secret')
    const [, stored] = vi.mocked(AllModel.saveUserAccessToken).mock.calls[0]
    expect(stored.id).toMatch(/^[a-f0-9]{64}$/)
    expect(decode(user.token!, 'secret')).toMatchObject({email: user.email, jti: stored.id})
    expect(stored.jwt).toBe(user.token)
})
