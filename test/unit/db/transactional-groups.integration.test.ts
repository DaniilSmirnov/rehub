/*
 * The transactional group model: transactions, the outbox and its relay, the group schedule and
 * what device writes publish. Needs a replica set (transactions). Opt-in, against a throwaway
 * database:
 *   MONGODB_INTEGRATION_TESTS=1 npx vitest run test/unit/db/transactional-groups.integration.test.ts
 * MONGODB_PORT_27017_TCP points to the server (default mongodb://127.0.0.1:27017).
 */
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest'

const enabled = process.env.MONGODB_INTEGRATION_TESTS === '1'
const HOUR = 3_600_000

describe.skipIf(!enabled)('transactional group model (real MongoDB)', () => {
    let db: any
    let tx: typeof import('../../../lib/db/transaction.ts')
    let outbox: typeof import('../../../lib/db/outbox.ts')
    let groupTasks: typeof import('../../../lib/db/group-tasks.ts')
    let GroupModel: any
    let AllModel: any
    let DeviceModel: any
    let Scheduler: typeof import('../../../lib/db/handlers/group/scheduler.ts').default
    let wire: any
    let root: any

    const col = (name: string) => db.connection.collection(name)
    // The queued broadcasts as {type, message}: the type is the name of the packed message
    const decoded = async() => {
        const entries = await col('outbox').find({kind: 'broadcast'}, {sort: {_id: 1}}).toArray()
        return entries.map((entry: any) => {
            const envelope = wire.Envelope.fromBinary(entry.payload.buffer)
            const type = envelope.message.typeUrl.split('/').pop()
            return {type, message: wire[type].fromBinary(envelope.message.value)}
        })
    }
    const types = async() => (await decoded()).map((envelope: any) => envelope.type)

    const group = (fields: Record<string, unknown>) => ({
        name: 'g', owner: {email: 'owner@x', name: 'Owner'}, users: ['owner@x'], privilege: 'user',
        class: 'once', repetitions: 0, duration: 0, isActive: false, state: 'ready',
        dates: [{start: new Date(Date.now() + HOUR), stop: new Date(Date.now() + 2 * HOUR)}],
        ...fields
    })

    beforeAll(async() => {
        process.env.MONGODB_DB_NAME = `devicehub_test_${process.pid}_${Date.now()}`
        db = (await import('../../../lib/db/index.js')).default
        tx = await import('../../../lib/db/transaction.ts')
        outbox = await import('../../../lib/db/outbox.ts')
        groupTasks = await import('../../../lib/db/group-tasks.ts')
        GroupModel = (await import('../../../lib/db/models/group/index.js')).default
        AllModel = (await import('../../../lib/db/models/all/index.js')).default
        DeviceModel = (await import('../../../lib/db/models/device/index.js')).default
        Scheduler = (await import('../../../lib/db/handlers/group/scheduler.ts')).default
        wire = await import('../../../lib/wire/wire.ts')
        await db.setup()
    })

    afterAll(async() => {
        await db?.connection.dropDatabase()
        await db?.connection.client.close()
    })

    beforeEach(async() => {
        for (const name of ['groups', 'users', 'devices', 'outbox', 'groupTasks', 'leases']) {
            await col(name).deleteMany({})
        }
        root = await GroupModel.createGroup(group({name: 'Common', privilege: 'root', class: 'bookable', isActive: true,
            dates: [{start: new Date(), stop: new Date(Date.now() + 10 * 365 * 24 * HOUR)}]}))
        await col('users').insertOne({email: 'owner@x', groups: {subscribed: [], quotas: {consumed: {duration: 0, number: 0},
            allocated: {duration: 1e12, number: 10}}}})
        await col('outbox').deleteMany({})
    })

    describe('transactions', () => {
        it('rolls back the writes and the queued broadcasts of a failed write', async() => {
            await expect(tx.withTransaction(async() => {
                await col('groups').updateOne({id: root.id}, {$set: {name: 'renamed'}})
                await db.groups.updateOne({id: root.id}, {$set: {name: 'renamed'}})
                await outbox.broadcast(new Uint8Array([1, 2, 3]))
                throw new Error('boom')
            })).rejects.toThrow('boom')

            // Only the write made outside the session (the raw collection) went through
            expect((await col('groups').findOne({id: root.id})).name).toBe('renamed')
            await col('groups').updateOne({id: root.id}, {$set: {name: 'Common'}})
            await expect(tx.withTransaction(async() => {
                await db.groups.updateOne({id: root.id}, {$set: {name: 'again'}})
                throw new Error('boom')
            })).rejects.toThrow('boom')
            expect((await col('groups').findOne({id: root.id})).name).toBe('Common')
            expect(await col('outbox').countDocuments()).toBe(0)
        })

        // Model code runs operations of one transaction concurrently. With driver 7 each of them
        // started the transaction, and the server refused all but one
        it('runs concurrent operations as the first ones of a transaction', async() => {
            await tx.withTransaction(async() => {
                await Promise.all([
                    db.groups.updateOne({id: root.id}, {$set: {name: 'concurrent'}}),
                    db.users.updateOne({email: 'owner@x'}, {$set: {name: 'Owner'}}),
                    db.devices.find({}).toArray(),
                ])
            })
            expect((await col('groups').findOne({id: root.id})).name).toBe('concurrent')
        })

        it('waits for an outbox entry queued without an await', async() => {
            await tx.withTransaction(async() => {
                void outbox.broadcast(new Uint8Array([7]))
            })
            expect(await col('outbox').countDocuments()).toBe(1)
        })

        it('joins the transaction of the caller', async() => {
            await expect(tx.withTransaction(async() => {
                await GroupModel.updateGroupName(root.id, 'inner')
                throw new Error('outer fails')
            })).rejects.toThrow('outer fails')
            expect((await col('groups').findOne({id: root.id})).name).toBe('Common')
            expect(await col('outbox').countDocuments()).toBe(0)
        })
    })

    describe('group writes', () => {
        it('queue their GroupChange and keep the schedule in step', async() => {
            const created = await GroupModel.createGroup(group({}))
            expect(await types()).toEqual(['GroupChangeMessage', 'GroupUserChangeMessage'])
            const tasks = await col('groupTasks').find({groupId: created.id}).sort({dueAt: 1}).toArray()
            expect(tasks.map((task: any) => task.type)).toEqual(['ACTIVATE', 'EXPIRE_WINDOW'])

            await GroupModel.deleteUserGroup(created.id)
            expect(await col('groupTasks').countDocuments({groupId: created.id})).toBe(0)
        })

        it('leave nothing behind when they fail half way', async() => {
            const created = await GroupModel.createGroup(group({}))
            await col('devices').insertOne({serial: 's1', group: {id: root.id, origin: root.id}})
            await col('outbox').deleteMany({})
            // The user has no quota left: the device lists stay as they were
            await col('users').updateOne({email: 'owner@x'}, {$set: {'groups.quotas.allocated.duration': 0}})
            await expect(GroupModel.addGroupDevices(created, ['s1'])).rejects.toBe('quota is reached')
            expect((await col('groups').findOne({id: created.id})).devices).toEqual([])
            expect(await col('outbox').countDocuments()).toBe(0)
        })
    })

    describe('device writes', () => {
        it('move the device between origin groups and publish it', async() => {
            const other = await GroupModel.createGroup(group({name: 'lab', class: 'bookable', isActive: true,
                dates: [{start: new Date(), stop: new Date(Date.now() + 100 * HOUR)}]}))
            await AllModel.saveDeviceInitialState('s1', {provider: {name: 'p1', channel: 'c'}})
            expect((await col('groups').findOne({id: root.id})).devices).toEqual(['s1'])
            await col('outbox').deleteMany({})

            await GroupModel.updateDeviceOriginGroup('s1', other, 'sig')
            const device = await col('devices').findOne({serial: 's1'})
            expect(device.group).toMatchObject({id: other.id, origin: other.id})
            expect((await col('groups').findOne({id: root.id})).devices).toEqual([])
            expect((await col('groups').findOne({id: other.id})).devices).toEqual(['s1'])

            const sent = await decoded()
            expect(sent.map((envelope: any) => envelope.type)).toContain('DeviceChangeMessage')
            expect(sent.map((envelope: any) => envelope.type)).toContain('DeviceGroupChangeMessage')
            const change = sent.find((envelope: any) => envelope.type === 'DeviceChangeMessage').message
            // The websocket filters on the current group of the device
            expect(change.device.group).toMatchObject({id: other.id, origin: other.id})
            expect(change.oldOriginGroupId).toBe(root.id)
        })

        it('publish nothing for a field the apps are not told about', async() => {
            await AllModel.saveDeviceInitialState('s1', {provider: {name: 'p1', channel: 'c'}})
            await col('outbox').deleteMany({})
            await AllModel.setDeviceBattery('s1', {status: 'charging', health: 'good', source: 'usb', level: 50, scale: 100, temp: 30, voltage: 4})
            await AllModel.saveDeviceIdentity('s1', {model: 'M'})
            expect(await types()).toEqual(['DeviceChangeMessage'])
        })

        it('release a deleted device from its user', async() => {
            await AllModel.saveDeviceInitialState('s1', {provider: {name: 'p1', channel: 'c'}})
            await col('devices').updateOne({serial: 's1'}, {$set: {owner: {email: 'u@x'}}})
            await col('outbox').deleteMany({})
            await DeviceModel.deleteDevice('s1')
            expect(await col('outbox').countDocuments({kind: 'ungroup', serial: 's1'})).toBe(1)
            expect(await types()).toEqual(['DeviceChangeMessage', 'DeviceGroupChangeMessage'])
        })
    })

    describe('outbox relay', () => {
        it('sends the queued broadcasts in order, once, from the lease holder only', async() => {
            for (let i = 0; i < 5; i++) {
                await outbox.broadcast(new Uint8Array([i]))
            }
            const sent: number[][] = []
            const transport = (name: string) => ({sendBroadcast: (body: Uint8Array) => sent.push([name.length, ...body])})
            const txmanager = {runTransaction: async() => undefined}
            const a = outbox.startOutboxRelay({transport: transport('a') as any, txmanager: txmanager as any, owner: 'a'})
            const b = outbox.startOutboxRelay({transport: transport('bb') as any, txmanager: txmanager as any, owner: 'bb'})
            await expect.poll(() => col('outbox').countDocuments(), {timeout: 5000}).toBe(0)
            await a.stop()
            await b.stop()
            expect(sent.map(([, byte]) => byte)).toEqual([0, 1, 2, 3, 4])
            expect(new Set(sent.map(([name]) => name)).size).toBe(1)
        })

        it('retries an Ungroup that failed', async() => {
            await col('devices').insertOne({serial: 's1', provider: {name: 'p1'}})
            await outbox.ungroup('s1')
            let calls = 0
            const txmanager = {runTransaction: async() => {
                if (++calls === 1) {throw new Error('device busy')}
            }}
            const relay = outbox.startOutboxRelay({transport: {sendBroadcast: () => undefined} as any, txmanager: txmanager as any})
            await expect.poll(() => col('outbox').countDocuments({kind: 'ungroup'}), {timeout: 8000}).toBe(0)
            await relay.stop()
            expect(calls).toBe(2)
        })
    })

    describe('group schedule', () => {
        it('runs a due task once with several schedulers', async() => {
            const created = await GroupModel.createGroup(group({
                dates: [{start: new Date(Date.now() - 2 * HOUR), stop: new Date(Date.now() - HOUR)}]
            }))
            expect((await col('groupTasks').find({groupId: created.id}).toArray()).map((task: any) => task.type))
                .toEqual(['EXPIRE_GROUP'])

            const schedulers = [new Scheduler(), new Scheduler(), new Scheduler()]
            const claimed = (await Promise.all(schedulers.map(scheduler => scheduler.claimNext()))).filter(task => task !== null)
            expect(claimed).toHaveLength(1)
            const winner = schedulers.find(scheduler => scheduler.owner === claimed[0].owner)!
            await winner.runTask(claimed[0])

            expect(await col('groups').findOne({id: created.id})).toBeNull()
            expect(await col('groupTasks').countDocuments({groupId: created.id})).toBe(0)
            // The deletion was published once
            const deleted = (await decoded()).filter((envelope: any) => envelope.type === 'GroupChangeMessage')
                .map((envelope: any) => envelope.message)
                .filter((message: any) => message.action === 'deleted')
            expect(deleted).toHaveLength(1)
        })

        it('does nothing for a task replanned while it was claimed', async() => {
            const created = await GroupModel.createGroup(group({
                dates: [{start: new Date(Date.now() - HOUR), stop: new Date(Date.now() + HOUR)}]
            }))
            const scheduler = new Scheduler()
            const task = await scheduler.claimNext()
            expect(task?.type).toBe('ACTIVATE')
            await groupTasks.replanGroup(created.id)
            await scheduler.runTask(task!)
            expect((await col('groups').findOne({id: created.id})).isActive).toBe(false)
            // The new plan is still there to run
            expect(await col('groupTasks').countDocuments({_id: `${created.id}:ACTIVATE`})).toBe(1)
        })

        it('activates a group and moves its devices in', async() => {
            const created = await GroupModel.createGroup(group({
                dates: [{start: new Date(Date.now() - HOUR), stop: new Date(Date.now() + HOUR)}]
            }))
            await AllModel.saveDeviceInitialState('s1', {provider: {name: 'p1', channel: 'c'}})
            await col('groups').updateOne({id: created.id}, {$set: {devices: ['s1']}})
            const scheduler = new Scheduler()
            await scheduler.runTask((await scheduler.claimNext())!)
            expect((await col('groups').findOne({id: created.id})).isActive).toBe(true)
            expect((await col('devices').findOne({serial: 's1'})).group.id).toBe(created.id)
            expect((await col('groupTasks').find({groupId: created.id}).toArray()).map((task: any) => task.type))
                .toEqual(['EXPIRE_WINDOW'])
        })

        it('hands a window of a repeating group back and waits for the next one', async() => {
            const created = await GroupModel.createGroup(group({class: 'hourly', repetitions: 2, isActive: true,
                dates: [
                    {start: new Date(Date.now() - 2 * HOUR), stop: new Date(Date.now() - HOUR)},
                    {start: new Date(Date.now() + HOUR), stop: new Date(Date.now() + 2 * HOUR)},
                ]}))
            const scheduler = new Scheduler()
            await scheduler.runTask((await scheduler.claimNext())!)
            const after = await col('groups').findOne({id: created.id})
            expect(after).toMatchObject({isActive: false, repetitions: 1})
            expect(after.dates).toHaveLength(1)
            expect((await col('groupTasks').find({groupId: created.id}).sort({dueAt: 1}).toArray()).map((task: any) => task.type))
                .toEqual(['ACTIVATE', 'EXPIRE_WINDOW'])
        })
    })
})
