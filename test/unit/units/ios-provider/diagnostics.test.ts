import {EventEmitter} from 'node:events'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
const state = vi.hoisted(() => ({observer: null as any, manager: null as any, handle: null as any,
    shutdown: null as any, close: vi.fn(), fork: vi.fn()}))
vi.mock('../../../../lib/util/lifecycle.js', () => ({default: {observe: (fn: any) => {state.shutdown = fn}, fatal: vi.fn()}}))
vi.mock('../../../../lib/util/srv.js', () => ({default: {resolve: async() => [{url: 'tcp://selected:1234'}], attempt: async(records: any, fn: any) => fn(records[0])}}))
vi.mock('../../../../lib/units/ios-device/plugins/touch/esp32touch.js', () => ({Esp32Touch: {listPorts: async() => []}}))
vi.mock('../../../../lib/units/provider/control.js', () => ({createProviderControl: (name: any, endpoint: any, handle: any) => {
    state.handle = handle; return {close: state.close}
}}))
vi.mock('../../../../lib/units/ios-provider/IOSObserver.js', () => ({default: class extends EventEmitter {
    devices = new Set<string>()
    listen = vi.fn()
    stop = vi.fn()
    refresh = vi.fn().mockResolvedValue(undefined)
    hasDevice(id: string) {return this.devices.has(id)}
    constructor() {super(); state.observer = this}
}}))
vi.mock('../../../../lib/util/ProcessManager.js', () => ({
    ResourcePool: class {},
    ProcessManager: class {
        entries = new Map<string, any>()
        stop = vi.fn(async(id: string) => {this.callbacks.onCleanup(id)})
        cleanup = vi.fn(async() => {this.entries.clear()})
        clearTimer = vi.fn()
        setTimer = vi.fn()
        checkHealth = vi.fn(() => [] as string[])
        constructor(public callbacks: any) {state.manager = this}
        has(id: string) {return this.entries.has(id)}
        get(id: string) {return this.entries.get(id)}
        setState(id: string, value: string) {if (this.entries.has(id)) this.entries.get(id).state = value}
        getStats() {return {running: [], starting: [], waiting: [], total: this.entries.size}}
        async create(id: string, context: any) {this.entries.set(id, {context, state: 'waiting'}); return true}
        async start(id: string) {
            if (!this.entries.has(id)) return false
            await this.callbacks.spawn(id, this.entries.get(id).context, [{wdaPort: 8100}])
            this.entries.get(id).state = 'running'
            this.callbacks.onReady(id)
            return true
        }
        async remove(id: string) {this.entries.delete(id)}
    },
}))
import provider from '../../../../lib/units/ios-provider/index.js'

beforeEach(async() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    await provider({name: 'ios-farm', wdaPorts: [8100], screenListenPorts: [8101], screenWsPorts: [8102],
        connectPorts: [8103], usbmuxPath: '', filter: null, screenWsUrlPattern: '', killTimeout: 100,
        publicIp: '127.0.0.1', endpoints: {processor: ['tcp://processor:1234']}, fork: state.fork})
    state.observer.devices.add('iphone')
    state.observer.emit('attached', 'iphone', false)
    await vi.waitFor(() => expect(state.fork).toHaveBeenCalledOnce())
})
afterEach(async() => {await state.shutdown(); vi.useRealTimers()})
describe('iOS provider diagnostics and recovery', () => {
    it('records readiness and pins workers to the control processor', async() => {
        const result = await state.handle('iphone', false)
        expect(result.diagnostics.status).toBe('ready')
        expect(state.fork).toHaveBeenCalledWith('iphone', expect.objectContaining({processorEndpoint: 'tcp://selected:1234'}))
    })
    it('refreshes discovery and restarts the worker on manual retry', async() => {
        await state.handle('iphone', true)
        await vi.waitFor(() => expect(state.fork).toHaveBeenCalledTimes(2))
        expect(state.observer.refresh).toHaveBeenCalledOnce()
        expect(state.manager.stop).toHaveBeenCalledWith('iphone')
        expect((await state.handle('iphone', false)).diagnostics.history).toEqual(expect.arrayContaining([
            expect.objectContaining({detail: 'Manual recovery requested'})]))
    })
    it('blocks busy devices and permits retry after release', async() => {
        state.manager.callbacks.onMessage('iphone', {}, {type: 'device-state', state: 'busy'})
        expect((await state.handle('iphone', false)).diagnostics).toMatchObject({canRetry: false, retryBlockedReason: 'Device is in use'})
        await expect(state.handle('iphone', true)).rejects.toThrow('Device is in use')
        expect(state.manager.stop).not.toHaveBeenCalled()
        state.manager.callbacks.onMessage('iphone', {}, {type: 'device-state', state: 'idle'})
        expect((await state.handle('iphone', false)).diagnostics.canRetry).toBe(true)
    })
    it('keeps WDA failure details when the worker subsequently exits', async() => {
        state.manager.callbacks.onMessage('iphone', {}, {type: 'device-error', message: 'WDA signing failed'})
        state.manager.callbacks.onError('iphone', {}, new Error('Exit code 1'))
        const {diagnostics} = await state.handle('iphone', false)
        expect(diagnostics.reason).toBe('ios_worker_error')
        expect(diagnostics.history).toEqual(expect.arrayContaining([expect.objectContaining({detail: 'WDA signing failed'})]))
    })
    it('does not spawn for a device that remains absent after discovery', async() => {
        state.observer.devices.delete('iphone')
        state.observer.emit('detached', 'iphone', false)
        await state.handle('iphone', true)
        await vi.waitFor(async() => expect((await state.handle('iphone', false)).diagnostics.inProgress).toBe(false))
        const {diagnostics} = await state.handle('iphone', false)
        expect(diagnostics.status).toBe('disconnected')
        expect(diagnostics.reason).toBe('ios_disconnected')
        expect(state.fork).toHaveBeenCalledOnce()
        expect(state.manager.callbacks.shouldRestart('iphone')).toBe(false)
    })
    it('rejects duplicate manual requests', async() => {
        let finish!: () => void
        state.observer.refresh.mockImplementationOnce(() => new Promise<void>(resolve => {finish = resolve}))
        await state.handle('iphone', true)
        await expect(state.handle('iphone', true)).rejects.toThrow('Recovery is already running')
        finish()
        await vi.waitFor(() => expect(state.fork).toHaveBeenCalledTimes(2))
    })
    it('restarts workers that exceed the startup deadline', async() => {
        state.manager.checkHealth.mockReturnValueOnce(['iphone'])
        await vi.advanceTimersByTimeAsync(30_000)
        expect(state.manager.stop).toHaveBeenCalledWith('iphone')
        expect((await state.handle('iphone', false)).diagnostics.reason).toBe('worker_timeout')
    })
})
