import {afterEach, describe, expect, it, vi} from 'vitest'
import {fork, type ChildProcess} from 'node:child_process'
import path from 'node:path'
import {ResourcePool} from '../../../../lib/util/ProcessManager.ts'
import {RemoteWorkerManager, CapacityError, workerSerial} from '../../../../lib/units/provider/remote-devices/workers.ts'
import {ConflictError} from '../../../../lib/units/provider/remote-devices/manager.ts'
import type {WorkerConnectRequest} from '../../../../lib/units/provider/remote-devices/request.ts'

const WORKER = path.resolve(import.meta.dirname, '../../../support/fake-device-worker.mts')

const vnc = (overrides: Partial<WorkerConnectRequest> = {}): WorkerConnectRequest =>
    ({type: 'vnc', host: '10.0.0.7', port: 5900, ...overrides})

const until = async(check: () => boolean, timeoutMs = 10_000) => {
    const deadline = Date.now() + timeoutMs
    while (!check()) {
        if (Date.now() > deadline) {
            throw new Error('timed out')
        }
        await new Promise(resolve => setTimeout(resolve, 20))
    }
}

describe('RemoteWorkerManager', () => {
    let manager: RemoteWorkerManager
    let children: ChildProcess[]
    let spawned: {serial: string, request: WorkerConnectRequest, ports: number[]}[]
    let webhooks: {subscribe: any, unsubscribe: any, emit: any}

    const setup = ({ports = [7400, 7401, 7402, 7403], env = {}, maxFailures = 5, isTaken}: {
        ports?: number[], env?: Record<string, string>, maxFailures?: number, isTaken?: (serial: string) => boolean
    } = {}) => {
        children = []
        spawned = []
        webhooks = {subscribe: vi.fn(), unsubscribe: vi.fn(), emit: vi.fn()}
        manager = new RemoteWorkerManager({
            providerName: 'p1',
            portPool: new ResourcePool(ports),
            webhooks: webhooks as any,
            killTimeout: 5000,
            maxFailures,
            isTaken,
            spawn: (serial, request, workerPorts) => {
                spawned.push({serial, request, ports: workerPorts})
                const child = fork(WORKER, [], {stdio: 'ignore', env: {...process.env, ...env}})
                children.push(child)
                return child
            }
        })
        return manager
    }

    afterEach(async() => {
        await manager?.shutdown()
        children?.forEach(child => child.kill('SIGKILL'))
    })

    it('names a device after its type and address, or takes the given serial', () => {
        expect(workerSerial(vnc())).toBe('vnc-10.0.0.7-5900')
        expect(workerSerial(vnc({host: 'fe80::1'}))).toBe('vnc-fe80__1-5900')
        expect(workerSerial(vnc({serial: 'tv-1'}))).toBe('tv-1')
    })

    it('starts a worker with ports from the pool and reports it connected once ready', async() => {
        setup()
        const device = await manager.connect(vnc({password: 'secret', webhook: 'http://hook'}))
        expect(device).toMatchObject({serial: 'vnc-10.0.0.7-5900', state: 'connecting', hasPassword: true})
        expect(device).not.toHaveProperty('password')
        expect(webhooks.subscribe).toHaveBeenCalledWith('vnc-10.0.0.7-5900', 'http://hook')

        await until(() => manager.get('vnc-10.0.0.7-5900')?.state === 'active')
        expect(spawned).toEqual([{serial: 'vnc-10.0.0.7-5900', request: expect.objectContaining({host: '10.0.0.7'}), ports: [7400, 7401]}])
        expect(webhooks.emit.mock.calls.map((call: unknown[]) => call[1])).toEqual(['device.connected', 'device.ready'])
    })

    it('gives a Tizen device four ports', async() => {
        setup()
        await manager.connect({type: 'tizen', host: '10.0.0.8', port: 26101})
        await until(() => spawned.length === 1)
        expect(spawned[0].ports).toEqual([7400, 7401, 7402, 7403])
    })

    it('refuses a device already connected, by serial or by address', async() => {
        setup({isTaken: serial => serial === 'adb-taken'})
        await manager.connect(vnc())
        await expect(manager.connect(vnc())).rejects.toThrow(ConflictError)
        await expect(manager.connect(vnc({serial: 'other'}))).rejects.toThrow(/already connected as "vnc-10.0.0.7-5900"/)
        await expect(manager.connect(vnc({port: 5901, serial: 'adb-taken'}))).rejects.toThrow(ConflictError)
    })

    it('refuses a device when the pool has no ports left and keeps no trace of it', async() => {
        setup({ports: [7400, 7401]})
        await manager.connect(vnc())
        await expect(manager.connect(vnc({port: 5901}))).rejects.toThrow(CapacityError)
        expect(manager.list().map(device => device.serial)).toEqual(['vnc-10.0.0.7-5900'])
    })

    it('stops the worker and frees its ports on disconnect', async() => {
        setup({ports: [7400, 7401]})
        await manager.connect(vnc())
        await until(() => manager.get('vnc-10.0.0.7-5900')?.state === 'active')

        expect(manager.disconnect('10.0.0.7', 5900)).toBe('vnc-10.0.0.7-5900')
        expect(manager.disconnect('10.0.0.9', 5900)).toBeUndefined()
        await until(() => !manager.has('vnc-10.0.0.7-5900'))
        await until(() => children[0].exitCode !== null || children[0].signalCode !== null)
        expect(webhooks.emit).toHaveBeenLastCalledWith('vnc-10.0.0.7-5900', 'device.disconnected', {reason: 'api'})

        // The ports are back in the pool
        await manager.connect(vnc({port: 5901}))
        await until(() => spawned.length === 2)
        expect(spawned[1].ports).toEqual([7400, 7401])
    })

    it('drops a device whose worker never gets ready', {timeout: 20_000}, async() => {
        setup({env: {FAKE_WORKER_CRASH: '1'}, maxFailures: 2})
        await manager.connect(vnc({webhook: 'http://hook'}))
        await until(() => !manager.has('vnc-10.0.0.7-5900'), 15_000)
        expect(spawned).toHaveLength(2)
        expect(webhooks.emit).toHaveBeenCalledWith('vnc-10.0.0.7-5900', 'device.connect_failed', {reason: 'worker failed 2 times'})
        expect(webhooks.unsubscribe).toHaveBeenCalledWith('vnc-10.0.0.7-5900')
    })

    it('restarts a worker that dies after it was ready', {timeout: 20_000}, async() => {
        setup()
        await manager.connect(vnc())
        await until(() => manager.get('vnc-10.0.0.7-5900')?.state === 'active')

        children[0].send({type: 'crash'})
        await until(() => spawned.length === 2 && manager.get('vnc-10.0.0.7-5900')?.state === 'active', 15_000)
        // Connected once, ready twice
        expect(webhooks.emit.mock.calls.map((call: unknown[]) => call[1])).toEqual(['device.connected', 'device.ready', 'device.ready'])
    })
})
