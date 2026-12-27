import {EventEmitter} from 'node:events'
import {beforeEach, describe, expect, it, vi} from 'vitest'

const state = vi.hoisted(() => ({io: null as any, transport: null as any, run: vi.fn(),
    db: {connect: vi.fn(), loadDevices: vi.fn(), loadUserDevices: vi.fn(), loadDevice: vi.fn(), loadDeviceBySerial: vi.fn()},
    all: {setDeviceNote: vi.fn(), loadDevice: vi.fn(), getInstalledApplications: vi.fn()},
    users: {updateUserSettings: vi.fn(), getUserAdbKeys: vi.fn()},
    recordAudit: vi.fn(async () => undefined), rooms: new Map<string, Set<{emit: (...args: any[]) => unknown}>>()}))
vi.mock('socket.io', () => ({Server: class extends EventEmitter {
    constructor() {super(); state.io = this}
    use() {}
    // Room broadcasts, as Socket.IO does them: one emit reaches every member
    to(room: string) {return {emit: (...args: any[]) => state.rooms.get(room)?.forEach(client => client.emit(...args))}}
}}))
vi.mock('http', () => ({default: {createServer: () => ({listen: vi.fn()})}}))
vi.mock('../../../../lib/db/index.js', () => ({default: {connect: state.db.connect}}))
vi.mock('../../../../lib/db/api.js', () => ({default: state.db}))
vi.mock('../../../../lib/db/models/all/index.js', () => ({default: state.all}))
vi.mock('../../../../lib/db/models/user/index.js', () => ({default: state.users}))
vi.mock('../../../../lib/db/audit.js', () => ({recordAudit: state.recordAudit}))
vi.mock('../../../../lib/util/lifecycle.js', () => ({default: {observe: vi.fn()}}))
vi.mock('../../../../lib/util/zmqsocket.js', () => ({DealerSocket: class {}}))
vi.mock('../../../../lib/wire/app-transport.js', () => ({AppTransport: class extends EventEmitter {
    sendCommand = vi.fn()
    registerBroadcast() {}
    constructor() {super(); state.transport = this}
}}))
vi.mock('../../../../lib/wire/transmanager.js', () => ({TransactionManager: class {runTransaction = state.run}}))
vi.mock('../../../../lib/units/websocket/support/silent-session.js', () => ({registerSilentNamespace: vi.fn()}))
import start from '../../../../lib/units/websocket/index.js'
import wireutil from '../../../../lib/wire/util.js'
import {DeviceReadyMessage, BatteryEvent, DeviceIntroductionMessage, JoinGroupMessage, DeviceLogcatEntryMessage, GroupUserChangeMessage} from '../../../../lib/wire/wire.js'

class Client extends EventEmitter {
    id: string
    disconnected = false
    sent: any[][] = []
    request: any
    handshake = {query: {}}
    constructor(id: string, group = 'g1') {
        super(); this.id = id
        this.request = {user: {email: id, name: id, group: id, privilege: 'user', adbKeys: [], groups: {subscribed: [group], lock: false, quotas: {}}}, internalJwt: 'jwt'}
    }
    anyListeners: ((event: string, ...args: any[]) => void)[] = []
    onAny(fn: (event: string, ...args: any[]) => void) {this.anyListeners.push(fn); return this}
    emit(event: string, ...args: any[]) {this.sent.push([event, ...args]); return true}
    async receive(event: string, ...args: any[]) {
        this.anyListeners.forEach(fn => fn(event, ...args))
        await Promise.all(this.listeners(event).map(fn => fn(...args)))
    }
    join(room: string) {state.rooms.set(room, (state.rooms.get(room) ?? new Set()).add(this))}
    leave(room: string) {state.rooms.get(room)?.delete(this)}
    disconnect() {
        this.disconnected = true
        for (const members of state.rooms.values()) {members.delete(this)}
        super.emit('disconnect')
    }
    result(rc: string) {return this.sent.find(([event, channel]) => event === 'tx.done' && channel === rc)?.[2]}
}
const devices = [{serial: 's1', group: {id: 'g1'}, provider: {name: 'p'}}, {serial: 's2', group: {id: 'g2'}, provider: {name: 'p'}}]
async function connect(id: string, group = 'g1') {
    const client = new Client(id, group)
    await state.io.listeners('connection')[0](client)
    return client
}
const broadcast = (type: any, body: any) => state.transport.emit('broadcast', wireutil.pack(type, type.create(body)))
beforeEach(async () => {
    vi.clearAllMocks()
    state.rooms.clear()
    state.db.loadDevices.mockImplementation(async (groups: string[]) => devices.filter(d => groups.includes(d.group.id)))
    state.db.loadUserDevices.mockResolvedValue([])
    state.db.loadDevice.mockImplementation(async (groups: string[], serial: string) => devices.find(d => d.serial === serial && groups.includes(d.group.id)))
    state.db.loadDeviceBySerial.mockImplementation(async (serial: string) => devices.find(d => d.serial === serial))
    state.all.loadDevice.mockImplementation(state.db.loadDevice)
    state.all.getInstalledApplications.mockResolvedValue([])
    state.users.getUserAdbKeys.mockResolvedValue([])
    state.run.mockResolvedValue({success: true, body: {}})
    await start({port: 0, secret: 'secret', ssid: 'ssid', storageUrl: 'http://storage/', endpoints: {proxy: []}})
})
describe('websocket client isolation and authorization', () => {
    it('delivers one device event per visible client without global fan-out', async () => {
        const a = await connect('a'), b = await connect('b'), outsider = await connect('c', 'g2')
        broadcast(DeviceReadyMessage, {serial: 's1', channel: 'solo'})
        expect(a.sent.filter(([e]) => e === 'device.change')).toHaveLength(1)
        expect(b.sent.filter(([e]) => e === 'device.change')).toHaveLength(1)
        expect(outsider.sent.filter(([e]) => e === 'device.change')).toHaveLength(0)
    })
    it('preserves serial and fields for subsequent clients when handlers transform a broadcast', async () => {
        const a = await connect('a'), b = await connect('b')
        broadcast(BatteryEvent, {serial: 's1', level: 75, scale: 100})
        expect(a.sent.at(-1)).toEqual(b.sent.at(-1))
        expect(b.sent.at(-1)?.[1].data.serial).toBe('s1')
    })
    it('does not reveal a newly introduced device to another group', async () => {
        const a = await connect('a'), b = await connect('b', 'g2')
        broadcast(DeviceIntroductionMessage, {serial: 's1', provider: {name: 'p'}})
        await vi.waitFor(() => expect(a.sent.some(([e]) => e === 'device.add')).toBe(true))
        expect(a.sent.some(([e]) => e === 'device.add')).toBe(true)
        expect(b.sent.some(([e]) => e === 'device.add')).toBe(false)
    })
    it('returns not_owner promptly for a release or shell command by another user', async () => {
        const client = await connect('a')
        await client.receive('group.kick', 's1', 'release', {requirements: {}})
        await client.receive('shell.command', 's1', 'shell', {command: 'id'})
        expect(client.result('release')?.data).toBe('not_owner')
        expect(client.result('shell')?.data).toBe('not_owner')
        expect(state.run).not.toHaveBeenCalled()
    })
    it('lets an admin release a visible device that another user holds', async () => {
        const b = await connect('b'), admin = await connect('admin')
        admin.request.user.privilege = 'admin'
        broadcast(JoinGroupMessage, {serial: 's1', owner: {email: 'b', name: 'b', group: 'b'}})
        await admin.receive('group.kick', 's1', 'release', {requirements: {}})
        expect(admin.result('release')?.success).toBe(true)
        expect(state.run).toHaveBeenCalledOnce()
        expect(state.run.mock.calls[0][2].typeName).toBe('UngroupMessage')
        expect(b.result('release')).toBeUndefined()
    })
    it('does not let an admin release a device outside their groups', async () => {
        const admin = await connect('admin')
        admin.request.user.privilege = 'admin'
        await admin.receive('group.kick', 's2', 'release', {requirements: {}})
        expect(admin.result('release')?.data).toBe('forbidden')
        expect(state.run).not.toHaveBeenCalled()
    })
    it('denies acquiring a device from an inaccessible group', async () => {
        const client = await connect('a')
        await client.receive('group.invite', 's2', 'acquire', {requirements: {}})
        expect(client.result('acquire')?.data).toBe('forbidden')
        expect(state.run).not.toHaveBeenCalled()
    })
    it('checks note access before writing and allows a visible device', async () => {
        const client = await connect('a')
        await client.receive('device.note', {serial: 's2', note: 'private'})
        expect(state.all.setDeviceNote).not.toHaveBeenCalled()
        await client.receive('device.note', {serial: 's1', note: 'allowed'})
        expect(state.all.setDeviceNote).toHaveBeenCalledExactlyOnceWith('s1', 'allowed')
    })
    it('allows personal settings but only administrators can change the global alert', async () => {
        const client = await connect('a')
        await client.receive('user.settings.update', {alertMessage: 'unauthorized'})
        expect(state.users.updateUserSettings).not.toHaveBeenCalled()
        await client.receive('user.settings.update', {theme: 'dark'})
        expect(state.users.updateUserSettings).toHaveBeenCalledWith('a', {theme: 'dark'})
        client.request.user.privilege = 'admin'
        await client.receive('user.settings.update', {alertMessage: 'authorized'})
        expect(state.users.updateUserSettings).toHaveBeenCalledTimes(2)
    })
    it('drops former ownership on takeover and sends logcat only to the owner', async () => {
        const a = await connect('a'), b = await connect('b')
        broadcast(JoinGroupMessage, {serial: 's1', owner: {email: 'a', name: 'a', group: 'a'}})
        broadcast(DeviceLogcatEntryMessage, {serial: 's1', message: 'private'})
        expect(a.sent.some(([e]) => e === 'logcat.entry')).toBe(true)
        expect(b.sent.some(([e]) => e === 'logcat.entry')).toBe(false)
        broadcast(JoinGroupMessage, {serial: 's1', owner: {email: 'b', name: 'b', group: 'b'}})
        await a.receive('shell.command', 's1', 'old', {command: 'id'})
        expect(a.result('old')?.data).toBe('not_owner')
    })
    it('shares a note with visible clients and excludes other groups', async () => {
        const a = await connect('a'), b = await connect('b'), c = await connect('c', 'g2')
        await a.receive('device.note', {serial: 's1', note: 'shared'})
        expect(b.sent.at(-1)?.[1].data).toEqual({serial: 's1', notes: 'shared'})
        expect(c.sent.some(([e]) => e === 'device.change')).toBe(false)
    })
    it('handles a failed database write without leaking a rejected Promise', async () => {
        const a = await connect('a')
        state.all.setDeviceNote.mockRejectedValueOnce(new Error('offline'))
        await expect(a.receive('device.note', {serial: 's1', note: 'shared'})).resolves.toBeUndefined()
        expect(a.sent.at(-1)).toEqual(['operation.error', {event: 'device.note', code: 'operation_failed'}])
    })
    it('revokes input and pending booking updates when group access is removed', async () => {
        let resolveApps: (value: any) => void = () => {}
        state.all.getInstalledApplications.mockReturnValueOnce(new Promise(resolve => {resolveApps = resolve}))
        const a = await connect('a')
        broadcast(JoinGroupMessage, {serial: 's1', owner: {email: 'a', name: 'a', group: 'a'}})
        broadcast(GroupUserChangeMessage, {users: ['a'], id: 'g1', isAdded: false, devices: ['s1']})
        await a.receive('input.type', 's1', {text: 'blocked'})
        expect(state.transport.sendCommand).not.toHaveBeenCalled()
        resolveApps(['private'])
        await new Promise(resolve => setImmediate(resolve))
        expect(a.sent.some(([e]) => e === 'device.application-s1')).toBe(false)
    })

    it('allows remote connect immediately after acquisition without waiting for its broadcast', async () => {
        const a = await connect('a')
        await a.receive('group.invite', 's1', 'acquire', {requirements: {}})
        expect(a.result('acquire')?.success).toBe(true)
        await a.receive('connect.start', 's1', 'remote')
        expect(a.result('remote')?.success).toBe(true)
        expect(state.run).toHaveBeenCalledTimes(2)
        expect(state.run.mock.calls[1][2].typeName).toBe('ConnectStartMessage')
    })
    it('does not grant ownership after a rejected acquisition', async () => {
        const a = await connect('a')
        state.run.mockRejectedValueOnce(new Error('busy'))
        await a.receive('group.invite', 's1', 'acquire', {requirements: {}})
        expect(a.result('acquire')?.success).toBe(false)
        await a.receive('connect.start', 's1', 'remote')
        expect(a.result('remote')?.data).toBe('not_owner')
        expect(state.run).toHaveBeenCalledTimes(1)
    })

    it('writes device commands and token changes to the audit log, not input events', async () => {
        const client = await connect('a')
        await client.receive('shell.command', 's1', 'shell', {command: 'id'})
        await client.receive('input.touchDown', 's1', {seq: 1, x: 0, y: 0})
        await client.receive('user.keys.accessToken.remove', {title: 'ci'})
        expect(state.recordAudit.mock.calls.map(([entry]: any[]) => entry)).toEqual([
            {action: 'shell.command', deviceSerial: 's1', details: {command: 'id'}, source: 'websocket',
                actor: {email: 'a', name: 'a', privilege: 'user'}},
            {action: 'user.keys.accessToken.remove', details: {title: 'ci', email: undefined}, source: 'websocket',
                actor: {email: 'a', name: 'a', privilege: 'user'}},
        ])
    })
})
