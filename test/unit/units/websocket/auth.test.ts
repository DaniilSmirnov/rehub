import {beforeEach, afterEach, describe, expect, it, vi} from 'vitest'
vi.mock('../../../../lib/db/api.js', () => ({default: {loadUser: vi.fn(), loadAccessTokenById: vi.fn()}}))
import db from '../../../../lib/db/api.js'
import auth from '../../../../lib/units/websocket/middleware/auth.js'
import * as jwt from '../../../../lib/util/jwtutil.js'
import type {Document, WithId} from 'mongodb'
import type {UserDocument} from '../../../../lib/db/documents.js'
import {partial} from '../../support/partial.js'
const secret = 'secret'
const user = partial<WithId<UserDocument>>({email: 'owner@x'})
const connect = async (payload: any, exp?: number) => {
    const packet: Function[] = []
    const socket: any = {request: {}, handshake: {auth: {token: jwt.encode({payload, secret, exp})}},
        use: (fn: Function) => packet.push(fn), disconnect: vi.fn()}
    const next = vi.fn()
    await auth({secret})(socket, next)
    return {socket, next, packet}
}
beforeEach(() => {vi.clearAllMocks(); vi.mocked(db.loadUser).mockResolvedValue(user)})
afterEach(() => vi.useRealTimers())
describe('Socket.IO authentication', () => {
    it('rejects a watch-only token before looking up a user', async () => {
        const {next} = await connect({email: user.email, watch: 's1'})
        expect(next).toHaveBeenCalledWith(expect.any(Error))
        expect(db.loadUser).not.toHaveBeenCalled()
    })
    it('rejects unknown users', async () => {
        vi.mocked(db.loadUser).mockResolvedValue(null)
        expect((await connect({email: 'missing'})).next).toHaveBeenCalledWith(expect.any(Error))
    })
    it('authenticates a user and accepts packets while the credential is valid', async () => {
        const {socket, next, packet} = await connect({email: user.email})
        expect(next).toHaveBeenCalledWith()
        expect(socket.request.user).toEqual({...user, adbKeys: []})
        const proceed = vi.fn()
        await packet[0](['input.type'], proceed)
        expect(proceed).toHaveBeenCalledWith()
    })
    it('reads a user without an adbKeys field as one with no keys', async () => {
        const withKeys = partial<WithId<UserDocument>>({email: user.email, adbKeys: [{title: 'k', fingerprint: 'f'}]})
        vi.mocked(db.loadUser).mockResolvedValue(withKeys)
        expect((await connect({email: user.email})).socket.request.user).toBe(withKeys)
        vi.mocked(db.loadUser).mockResolvedValue(partial<WithId<UserDocument>>({email: user.email}))
        expect((await connect({email: user.email})).socket.request.user.adbKeys).toEqual([])
    })
    it('disconnects an established connection after token expiry', async () => {
        vi.useFakeTimers()
        const {socket, packet} = await connect({email: user.email}, Date.now() + 1000)
        vi.advanceTimersByTime(1001)
        const proceed = vi.fn()
        await packet[0](['shell.command'], proceed)
        expect(socket.disconnect).toHaveBeenCalledWith(true)
        expect(proceed).toHaveBeenCalledWith(expect.any(Error))
    })
    it('disconnects after a revoked token leaves the revocation cache', async () => {
        vi.useFakeTimers()
        vi.mocked(db.loadAccessTokenById).mockResolvedValue(partial<WithId<Document>>({id: 'ws-revocable'}))
        const {socket, packet} = await connect({email: user.email, jti: 'ws-revocable'})
        vi.mocked(db.loadAccessTokenById).mockResolvedValue(null)
        vi.advanceTimersByTime(120001)
        const proceed = vi.fn()
        await packet[0](['shell.command'], proceed)
        expect(socket.disconnect).toHaveBeenCalledWith(true)
        expect(proceed).toHaveBeenCalledWith(expect.any(Error))
    })
})
describe('Socket.IO authentication with token scopes', () => {
    it('refuses read-only tokens', async () => {
        const {next} = await connect({email: user.email, scope: 'read'})
        expect(next).toHaveBeenCalledWith(expect.any(Error))
        expect(db.loadUser).not.toHaveBeenCalled()
    })
    it('drops admin rights for devices tokens', async () => {
        vi.mocked(db.loadUser).mockResolvedValue(partial<WithId<UserDocument>>({email: user.email, privilege: 'admin'}))
        const {socket, next} = await connect({email: user.email, scope: 'devices'})
        expect(next).toHaveBeenCalledWith()
        expect(socket.request.user.privilege).toBe('user')
        expect(socket.request.tokenScope).toBe('devices')
    })
})
