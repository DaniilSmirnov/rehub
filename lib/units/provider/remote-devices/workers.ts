import type {ChildProcess} from 'node:child_process'
import logger from '../../../util/logger.js'
import {ProcessManager, type ResourcePool} from '../../../util/ProcessManager.js'
import type {WorkerConnectRequest, WorkerDeviceType} from './request.js'
import type {WebhookHub} from './webhooks.js'
import {ConflictError} from './manager.js'

const log = logger.createLogger('provider:remote-workers')

/*
 * Ports a worker gets from the provider pool. Always a multiple of the
 * provider's allocation group (2) so ADB devices keep getting aligned pairs.
 *   vnc: [screen WebSocket, unused]
 *   tizen: [update WebSocket, sdb connect, app inspector, unused]
 */
export const WORKER_PORTS: Record<WorkerDeviceType, number> = {vnc: 2, tizen: 4}

export class CapacityError extends Error {}

/* A device as the API shows it */
export interface WorkerDevice extends Omit<WorkerConnectRequest, 'password'> {
    serial: string
    /* 'connecting' until its worker reports ready, and again while it is restarted */
    state: 'connecting' | 'active' | 'releasing'
    hasPassword?: boolean
}

interface WorkerEntry {
    request: WorkerConnectRequest
    serial: string
    state: WorkerDevice['state']
    /* Ever reported ready: a failure before that is a failed connection */
    established: boolean
    /* Worker failures since it was last ready */
    failures: number
}

export interface RemoteWorkerManagerOptions {
    providerName: string
    portPool: ResourcePool<number>
    spawn: (serial: string, request: WorkerConnectRequest, ports: number[]) => ChildProcess
    webhooks: WebhookHub
    /* Serials taken by other devices of the provider (e.g. ADB) */
    isTaken?: (serial: string) => boolean
    killTimeout?: number
    startupTimeoutMs?: number
    /* Consecutive worker failures without becoming ready before the device is dropped */
    maxFailures?: number
}

export const workerSerial = (request: Pick<WorkerConnectRequest, 'type' | 'host' | 'port' | 'serial'>) =>
    request.serial ?? `${request.type}-${request.host.replace(/[^\w.-]/g, '_')}-${request.port}`

const view = ({request: {password, ...request}, serial, state}: WorkerEntry): WorkerDevice => ({
    ...request,
    serial,
    state,
    ...request.type === 'vnc' ? {hasPassword: password !== undefined} : {}
})

/*
 * Devices served by a worker of their own (vnc-device, tizen-device) instead of
 * `adb connect`, connected through the provider API. The provider spawns the
 * worker with ports from its pool, restarts it when it dies and drops the
 * device after `maxFailures` failures in a row: before the worker was ever
 * ready that is a failed connection, after it a lost device. State lives in
 * memory only.
 */
export class RemoteWorkerManager {
    private devices = new Map<string, WorkerEntry>()
    private releases = new Map<string, Promise<void>>()
    private readonly processes: ProcessManager<WorkerConnectRequest, number>
    private readonly maxFailures: number

    constructor(private options: RemoteWorkerManagerOptions) {
        this.maxFailures = options.maxFailures ?? 5
        this.processes = new ProcessManager<WorkerConnectRequest, number>({
            spawn: (serial, request, ports) => {
                log.info('Spawning %s worker "%s" with ports [%s]', request.type, serial, ports.join(', '))
                return options.spawn(serial, request, ports)
            },
            onReady: serial => this.workerReady(serial),
            onError: (serial, _request, err) => this.workerFailed(serial, err),
            shouldRestart: serial => this.shouldRestart(serial)
        }, {
            killTimeout: options.killTimeout ?? 30_000,
            healthCheckConfig: {startupTimeoutMs: options.startupTimeoutMs ?? 60_000},
            resourcePool: options.portPool
        })
    }

    has(serial: string) {
        return this.devices.has(serial)
    }

    list(): WorkerDevice[] {
        return Array.from(this.devices.values(), view)
    }

    get(serial: string): WorkerDevice | undefined {
        const device = this.devices.get(serial)
        return device && view(device)
    }

    /* Serial of the device connected to host:port, if any */
    find(host: string, port: number) {
        for (const device of this.devices.values()) {
            if (device.request.host === host && device.request.port === port) {
                return device.serial
            }
        }
        return undefined
    }

    /* Registers the device and starts its worker in the background */
    async connect(request: WorkerConnectRequest): Promise<WorkerDevice> {
        const serial = workerSerial(request)
        if (this.devices.has(serial) || this.options.isTaken?.(serial)) {
            throw new ConflictError(`Device "${serial}" is already connected`)
        }
        const existing = this.find(request.host, request.port)
        if (existing) {
            throw new ConflictError(`${request.host}:${request.port} is already connected as "${existing}"`)
        }

        const entry: WorkerEntry = {request, serial, state: 'connecting', established: false, failures: 0}
        this.devices.set(serial, entry)

        const created = await this.processes.create(serial, request, {resourceCount: WORKER_PORTS[request.type]})
            .catch(() => null)
        if (!created) {
            this.devices.delete(serial)
            throw new CapacityError('No free ports left on the provider')
        }

        if (request.webhook) {
            this.options.webhooks.subscribe(serial, request.webhook)
        }
        log.info('Connecting %s device "%s" at %s:%s', request.type, serial, request.host, String(request.port))
        void this.processes.start(serial)
        return view(entry)
    }

    /* Stops the device in the background. Returns its serial, undefined if no worker device is there */
    disconnect(host: string, port: number) {
        const serial = this.find(host, port)
        if (serial) {
            void this.release(serial, {reason: 'api'})
        }
        return serial
    }

    async shutdown() {
        await Promise.all(Array.from(this.devices.keys(), serial => this.release(serial, {reason: 'shutdown'})))
        await this.processes.cleanup()
    }

    private workerReady(serial: string) {
        const device = this.served(serial)
        if (!device) {
            return
        }

        device.failures = 0
        device.state = 'active'
        if (!device.established) {
            device.established = true
            log.info('%s device "%s" connected', device.request.type, serial)
            this.options.webhooks.emit(serial, 'device.connected')
        }
        this.options.webhooks.emit(serial, 'device.ready')
    }

    private workerFailed(serial: string, err: Error) {
        const device = this.served(serial)
        if (!device) {
            return
        }

        device.failures += 1
        device.state = 'connecting'
        log.warn('Worker of "%s" failed (%s in a row): %s', serial, String(device.failures), err.message)
    }

    private shouldRestart(serial: string) {
        const device = this.served(serial)
        if (!device) {
            return false
        }
        if (device.failures < this.maxFailures) {
            return true
        }

        const reason = device.established ? 'worker_failed' : `worker failed ${device.failures} times`
        void this.release(serial, {reason}, device.established ? 'device.disconnected' : 'device.connect_failed')
        return false
    }

    private served(serial: string) {
        const device = this.devices.get(serial)
        return device && device.state !== 'releasing' ? device : undefined
    }

    /* Idempotent: a second call waits for the release in progress */
    private release(
        serial: string,
        data: Record<string, unknown>,
        event: 'device.disconnected' | 'device.connect_failed' = 'device.disconnected'
    ): Promise<void> {
        const inProgress = this.releases.get(serial)
        if (inProgress) {
            return inProgress
        }
        const device = this.devices.get(serial)
        if (!device) {
            return Promise.resolve()
        }

        log.info('Releasing %s device "%s"', device.request.type, serial)
        device.state = 'releasing'
        this.options.webhooks.emit(serial, event, data)
        this.options.webhooks.unsubscribe(serial)

        const release = (this.processes.has(serial) ? this.processes.remove(serial) : Promise.resolve())
            .catch(err => log.error('Error stopping worker of "%s": %s', serial, err?.message || err))
            .finally(() => {
                this.devices.delete(serial)
                this.releases.delete(serial)
            })
        this.releases.set(serial, release)
        return release
    }
}
