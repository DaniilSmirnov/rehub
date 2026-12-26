import {afterEach, describe, expect, it, vi} from 'vitest'
import yargs from 'yargs'

const {provider, device, vncDevice, tizenDevice, fork} = vi.hoisted(() => ({
    provider: vi.fn(async(options: any) => options),
    device: vi.fn(async(options: any) => options),
    vncDevice: vi.fn(async(options: any) => options),
    tizenDevice: vi.fn(async(options: any) => options),
    fork: vi.fn()
}))
vi.mock('../../../lib/units/provider/index.js', () => ({default: provider}))
vi.mock('../../../lib/units/device/index.js', () => ({default: device}))
vi.mock('../../../lib/units/vnc-device/index.js', () => ({default: vncDevice}))
vi.mock('../../../lib/units/tizen-device/index.js', () => ({default: tizenDevice}))
vi.mock('child_process', () => ({fork}))

import * as providerCommand from '../../../lib/cli/provider/index.js'
import * as deviceCommand from '../../../lib/cli/device/index.js'
import * as vncDeviceCommand from '../../../lib/cli/vnc-device/index.js'
import * as tizenDeviceCommand from '../../../lib/cli/tizen-device/index.js'

afterEach(() => vi.clearAllMocks())

const startProvider = async(flags: string[] = []) => {
    await yargs([
        'provider', ...flags,
        '--name', 'test-provider',
        '--public-ip', '127.0.0.1',
        '--storage-url', 'http://127.0.0.1:7100',
        '--connect-processor', 'tcp://127.0.0.1:7114',
        '--group-timeout', '900',
        '--secret', 'test-secret-0123456789',
        '--silent-allowed-email', 'global@example.test'
    ]).command(providerCommand).exitProcess(false).strict().parseAsync()

    return provider.mock.calls[0][0]
}

/* Runs the worker CLI on the arguments the provider forked it with */
const workerOptions = async(options: any, overrides?: unknown) => {
    options.fork('10.0.0.5:5555', [7400, 7401], 'tcp://127.0.0.1:7114', overrides)
    // child_process serializes CLI argument values to strings.
    const workerArgs = fork.mock.calls[0][1].map(String)
    await yargs(workerArgs).command(deviceCommand).exitProcess(false).strict().parseAsync()
    return device.mock.calls[0][0]
}

describe('provider CLI: remote device API', () => {
    it('keeps the API disabled by default', async() => {
        expect((await startProvider()).api).toBeNull()
    })

    it('enables the API', async() => {
        const options = await startProvider(['--enable-api', '--api-host', '127.0.0.1', '--api-port', '7131'])
        expect(options.api).toEqual({host: '127.0.0.1', port: 7131, recoveryTimeoutMs: 30_000})
    })

    it('sets how long an API device may take to recover', async() => {
        const options = await startProvider(['--enable-api', '--api-recovery-timeout', '5'])
        expect(options.api.recoveryTimeoutMs).toBe(5000)
    })

    it('uses the global settings for regular devices', async() => {
        const worker = await workerOptions(await startProvider())
        expect(worker).toMatchObject({
            silent: false,
            silentAllowedEmail: ['global@example.test'],
            groupTimeout: 900_000,
            connectUrlPattern: '${publicIp}:${publicPort}'
        })
        expect(worker.groupId).toBeUndefined()
        expect(worker.connectUrl).toBeUndefined()
        expect(worker.hideHeader).toBe(false)
    })

    it('applies the per-device settings of a silent API device', async() => {
        const worker = await workerOptions(await startProvider(), {
            silent: true,
            silentAllowedEmail: ['a@example.test', 'b@example.test'],
            groupTimeout: 60,
            connectUrl: 'adb.example.test:15555',
            hideHeader: true
        })
        expect(worker).toMatchObject({
            silent: true,
            silentAllowedEmail: ['a@example.test', 'b@example.test'],
            groupTimeout: 60_000,
            connectUrl: 'adb.example.test:15555',
            connectUrlPattern: '${publicIp}:${publicPort}',
            hideHeader: true,
            serial: '10.0.0.5:5555',
            provider: 'test-provider'
        })
    })

    it('passes a full connect command verbatim, never as a template', async() => {
        const command = 'custom-adb connect <%= publicPort %> ${publicIp}'
        const worker = await workerOptions(await startProvider(), {silent: true, silentAllowedEmail: [], connectUrl: command})
        expect(worker.connectUrl).toBe(command)
    })

    it('places a grouped API device into its group, never silent', async() => {
        const worker = await workerOptions(await startProvider(['--silent']), {
            silent: false,
            silentAllowedEmail: [],
            groupId: 'group-42'
        })
        expect(worker).toMatchObject({silent: false, silentAllowedEmail: [], groupId: 'group-42', groupTimeout: 900_000})
    })
})

describe('provider CLI: worker flags', () => {
    it('does not lock rotation unless asked to', async() => {
        expect((await workerOptions(await startProvider())).lockRotation).toBe(false)
    })

    it('locks rotation when asked to', async() => {
        expect((await workerOptions(await startProvider(['--lock-rotation']))).lockRotation).toBe(true)
    })
})

describe('provider CLI: cleanup folders', () => {
    it('cleans no folder by default', async() => {
        const worker = await workerOptions(await startProvider())
        expect(worker.cleanupFolder).toEqual([])
    })

    it('passes the cleanup folders on to the device worker', async() => {
        const options = await startProvider(['--cleanup-folder', '/sdcard/Download', '/data/local/tmp'])
        const worker = await workerOptions(options)
        expect(worker.cleanupFolder).toEqual(['/sdcard/Download', '/data/local/tmp'])
    })

    // The local command puts the serials right after "provider" for this reason
    it('keeps serials given before the cleanup folders', async() => {
        const options = await startProvider(['serial-1', '--cleanup-folder', '/sdcard/Download'])
        expect(options.filter).toBeTypeOf('function')
        expect(options.filter('serial-1')).toBe(true)
        expect(options.filter('serial-2')).toBe(false)
    })
})

describe('provider CLI: VNC and Tizen workers', () => {
    /* Runs the worker CLI on the command line and environment the provider forked it with */
    const forkedWorker = async(request: any, ports: number[], flags: string[] = []) => {
        const options = await startProvider(['--enable-api', ...flags])
        options.forkWorker(`${request.type}-1`, request, ports, 'tcp://127.0.0.1:7114')
        const [, args, {env}] = fork.mock.calls[0]
        // The worker sees the variables the provider adds to its own environment
        const added = Object.keys(env).filter(key => !(key in process.env))
        Object.assign(process.env, env)
        try {
            await yargs(args).command(vncDeviceCommand).command(tizenDeviceCommand).exitProcess(false).strict().parseAsync()
        }
        finally {
            added.forEach(key => delete process.env[key])
        }
        return {args, worker: (request.type === 'vnc' ? vncDevice : tizenDevice).mock.calls[0][0]}
    }

    it('starts a VNC worker on the device and the allocated screen port', async() => {
        const {args, worker} = await forkedWorker(
            {type: 'vnc', host: '10.0.0.7', port: 5901, password: 'top secret', name: 'Kiosk', os: 'Linux', model: 'Panel', idleTtl: 60},
            [7400, 7401]
        )
        expect(worker).toMatchObject({
            serial: 'vnc-1',
            provider: 'test-provider',
            deviceUrl: '10.0.0.7',
            vncPort: 5901,
            screenPort: 7400,
            deviceName: 'Kiosk',
            deviceOs: 'Linux',
            deviceType: 'Panel',
            groupTimeout: 60_000,
            endpoints: {processor: ['tcp://127.0.0.1:7114']}
        })
        // Never on the command line, which every local user can read
        expect(worker.devicePassword).toBe('top secret')
        expect(args.join(' ')).not.toContain('top secret')
    })

    it('starts a Tizen worker on the device and three allocated ports', async() => {
        const {worker} = await forkedWorker({type: 'tizen', host: '10.0.0.8', port: 26101}, [7400, 7401, 7402, 7403])
        expect(worker).toMatchObject({
            serial: 'tizen-1',
            host: '10.0.0.8',
            port: 26101,
            publicPort: 7400,
            connectPort: 7401,
            appInspectPort: 7402,
            groupTimeout: 900_000
        })
    })

    it('has no VNC password unless one was given', async() => {
        const {worker} = await forkedWorker({type: 'vnc', host: '10.0.0.7', port: 5900}, [7400, 7401])
        expect(worker.devicePassword).toBeUndefined()
    })
})
