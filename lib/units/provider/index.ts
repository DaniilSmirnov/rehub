import type {EmulatorPool} from './emulator-pool.js'
import {isRecord} from '../../util/validation.js'
import {errorMessage as formatCaughtError} from '../../util/validation.js'
import { ChildProcess } from 'node:child_process'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import {background} from '../../util/background.js'
import { ProcessManager,ResourcePool } from '../../util/ProcessManager.js'
import srv from '../../util/srv.js'
import ADBObserver,{ ADBDevice,isOnline } from './ADBObserver.js'
import { createProviderControl } from './control.js'
import { DeviceDiagnostics } from './diagnostics.js'
import { createProviderApi } from './remote-devices/api.js'
import { DeviceForkOverrides,RemoteDeviceManager } from './remote-devices/manager.js'
import {RemoteWorkerManager} from './remote-devices/workers.js'
import type {WorkerConnectRequest} from './remote-devices/request.js'

type DeviceHandler = (device: ADBDevice, oldType?: ADBDevice['type']) => unknown

export interface Options {
    name: string
    adbHost: string
    adbPort: number
    /* Restart the local ADB server via `adbPath` when it goes down */
    adbAutostart: boolean
    adbPath: string
    /* Minutes of idle time after which a device is force-reconnected. 0 = off */
    idleDeviceReconnect: number
    ports: number[]
    allowRemote: boolean
    killTimeout: number
    deviceType: string
    endpoints: {
        // processor ROUTER endpoint(s) — resolved once at startup via SRV
        // weighted selection. The winning URL is passed to every forked device
        // so all devices under this provider share one processor.
        processor: string[]
    }
    filter: (serial: string) => boolean
    /* Android emulators the provider starts and keeps running. Disabled when null */
    emulators?: EmulatorPool | null
    fork: (serial: string, ports: number[], processorEndpoint: string, overrides?: DeviceForkOverrides) => ChildProcess
    /* Spawns the worker of a VNC or Tizen device connected through the API. Only adb devices without it */
    forkWorker?: (serial: string, request: WorkerConnectRequest, ports: number[], processorEndpoint: string) => ChildProcess
    /* HTTP API for connecting remote devices. Disabled when null */
    api?: {
        token?: string
        host: string
        port: number
        /* How long a freshly connected remote device may take to become usable */
        connectTimeoutMs?: number
        /* How long an established remote device may stay offline or without a ready worker */
        recoveryTimeoutMs?: number
    } | null
}

export interface Provider {
    /* Graceful shutdown, also run on process exit */
    stop: () => Promise<void>
}

export default async (options: Options): Promise<Provider | undefined> => {
    const log = logger.createLogger('provider')
    const diagnostics = new DeviceDiagnostics()

    // Startup timeout for device process
    const STARTUP_TIMEOUT_MS = 10 * 60 * 1000
    const BASE_DELAY = 10_000
    const RESOURCE_ALLOCATION_COUNT = 2

    // Check whether the ipv4 address contains a port indication
    if (options.adbHost.includes(':')) {
        log.error('Please specify adbHost without port')
        lifecycle.fatal()
    }

    // Resolve all endpoints, flatten records, pick first via srv.attempt.
    // Failover between records works only with srv+tcp:// (DNS-level selection).
    // Plain tcp:// always resolves to one record — ZMQ handles reconnects itself.
    // All forked devices get the same URL — one processor per provider.
    let selectedProcessorEndpoint: string
    try {
        const allRecords = (
            await Promise.all(options.endpoints.processor.map(e => srv.resolve(e)))
        ).flat()
        selectedProcessorEndpoint = await srv.attempt(allRecords, (record) => {
            log.info('Provider "%s": devices will connect to processor "%s"', options.name, record.url)
            return record.url
        })
    }
    catch (err: unknown) {
        log.fatal('Unable to resolve processor endpoint: %s', formatCaughtError(err) || err)
        lifecycle.fatal()
        return undefined
    }

    // To make sure that we always bind the same type of service to the same
    // port, we must ensure that we allocate ports in fixed groups.
    options.ports = options.ports.slice(0, options.ports.length - options.ports.length % RESOURCE_ALLOCATION_COUNT)

    // Resource pool for port allocation
    const portPool = new ResourcePool<number>(options.ports)

    const processManager = new ProcessManager<ADBDevice, number>({
        spawn: (id, context, resources) => {
            log.info('Spawning device process "%s" with ports [%s]', id, resources.join(', '))
            return options.fork(id, resources, selectedProcessorEndpoint, remoteDevices.forkOverrides(id))
        },
        onReady: (id) => {
            log.info('Device process "%s" is ready', id)
            remoteDevices.workerReady(id)
            diagnostics.record(id, 'ready', 'Worker is ready')
        },
        onError: (id, context, error) => {
            log.error('Device process "%s" error: %s', id, error.message)
            // A dead worker holds no session; the process manager restarts it
            diagnostics.record(id, 'waiting', error.message, 'worker_failed')
            tracker.setBusy(id, false)
            remoteDevices.workerFailed(id)
        },
        onCleanup: (id) => {
            log.info('Device process "%s" cleaned up', id)
        },
        /*
         * A worker dies when adb loses its device. Respawning it on a device that
         * is not usable only makes it die again: it is started once adb reports
         * the device back (see the 'update' handler). Ask adb now: the last poll
         * may predate the loss.
         */
        shouldRestart: async(id) => {
            await tracker.refresh().catch(err => log.warn('Unable to refresh adb devices: %s', err?.message))
            return tracker.getDevice(id)?.type === 'device'
        },
        onMessage: (id, context, message: unknown) => {
            if (!isRecord(message) || message.type !== 'device-state' || (message.state !== 'busy' && message.state !== 'idle')) {
                log.warn(`Unknown message from device "${id}": ${JSON.stringify(message)}`)
                return
            }

            // Pause/resume ADB health checks and idle reconnects for this
            // device so we never interfere with an active session.
            tracker.setBusy(id, message.state === 'busy')
            log.info('Device "%s" is now %s', id, message.state)
            remoteDevices.workerState(id, {state: message.state,
                email: typeof message.email === 'string' ? message.email : undefined,
                reason: typeof message.reason === 'string' ? message.reason : undefined})
        }
    }, {
        killTimeout: options.killTimeout,
        healthCheckConfig: {
            startupTimeoutMs: STARTUP_TIMEOUT_MS
        },
        resourcePool: portPool
    })

    let statsTimer: NodeJS.Timeout
    const stats = (twice = true) => {
        const processStats = processManager.getStats()

        log.info(`Providing ${processStats.running.length} of ${processStats.total} device(s); starting: [${
            processStats.starting.join(', ')
        }], waiting: [${
            processStats.waiting.join(', ')
        }]`)
        log.info(`Providing all ${processStats.total} of ${tracker.count} device(s)`)

        if (twice) {
            clearTimeout(statsTimer)
            statsTimer = setTimeout(stats, BASE_DELAY, false)
        }
    }

    // Helper for ignoring unwanted devices
    const filterDevice = (listener: DeviceHandler) => (
        (device: ADBDevice, oldType?: ADBDevice['type']) => {
            if (device.serial === '????????????' || !device.serial?.trim()) {
                log.warn('ADB lists a weird device: "%s"', device.serial)
                return false
            }
            // Being released by the API: adb may still list it, but it is not ours to serve
            if (remoteDevices.isReleasing(device.serial)) {
                return false
            }
            // Explicitly requested through the API
            if (remoteDevices.has(device.serial)) {
                return listener(device, oldType)
            }
            if (!options.allowRemote && device.serial.includes(':')) {
                log.info('Filtered out remote device "%s", use --allow-remote to override', device.serial)
                return false
            }
            if (options.filter && !options.filter(device.serial)) {
                log.info('Filtered out device "%s"', device.serial)
                return false
            }
            return listener(device, oldType)
        }
    )

    /* Stops the worker of a device and frees its ports. Shared by ADB-found and API devices */
    const removeWorker = async(serial: string) => {
        if (!processManager.has(serial)) {
            return
        }

        try {
            log.info('Removing device %s', serial)
            await processManager.remove(serial)
        }
        catch (err) {
            log.error('Error removing device process "%s": %s', serial, err)
        }
    }

    // Keep the managed entry so a recovered transport can start its worker again.
    const stoppingWorkers = new Map<string, Promise<void>>()
    const stopWorker = (serial: string) => {
        const pending = stoppingWorkers.get(serial)
        if (pending) {return pending}
        const stopping = processManager.stop(serial).then(() => {
            processManager.setState(serial, 'waiting')
            tracker.setBusy(serial, false)
        }).finally(() => stoppingWorkers.delete(serial))
        stoppingWorkers.set(serial, stopping)
        return stopping
    }

    const startDeviceWork = async(device: ADBDevice, restart = false) => {
        await stoppingWorkers.get(device.serial)
        if (!processManager.has(device.serial)) {return stats(false)}

        const managedProcess = processManager.get(device.serial)
        if (!managedProcess) {return}

        if (restart) {
            log.warn('Trying to start device again, delay 10 sec [%s]', device.serial)
            await new Promise(r => setTimeout(r, BASE_DELAY))
        }

        // Not usable (any more): the 'update' handler starts it once adb reports it back
        if (tracker.getDevice(device.serial)?.type !== 'device') {
            log.info('Device "%s" is not ready in adb, waiting for it', device.serial)
            return stats(false)
        }

        log.info('Starting work for device "%s"', device.serial)

        const started = await processManager.start(device.serial)

        if (!started) {
            log.error('Failed to start device process [%s]', device.serial)
            return startDeviceWork(device, true)
        }

        stats()
    }

    // Track and manage devices
    const tracker = new ADBObserver({
        intervalMs: 3000,
        port: options.adbPort,
        host: options.adbHost,
        adbAutostart: options.adbAutostart,
        adbPath: options.adbPath,
        idleReconnectMinutes: options.idleDeviceReconnect
    })

    // Devices connected on demand through the provider API
    const remoteDevices = new RemoteDeviceManager({
        providerName: options.name,
        tracker,
        removeWorker,
        connectTimeoutMs: options.api?.connectTimeoutMs,
        recoveryTimeoutMs: options.api?.recoveryTimeoutMs
    })

    // VNC and Tizen devices connected through the API, each with a worker of its own
    const forkWorker = options.forkWorker
    const remoteWorkers = options.api && forkWorker ? new RemoteWorkerManager({
        providerName: options.name,
        portPool,
        webhooks: remoteDevices.webhooks,
        killTimeout: options.killTimeout,
        isTaken: serial => processManager.has(serial) || remoteDevices.has(serial) || !!tracker.getDevice(serial),
        spawn: (serial, request, ports) => forkWorker(serial, request, ports, selectedProcessorEndpoint)
    }) : undefined

    if (options.adbAutostart) {
        log.info('ADB server autostart is enabled (adb path: "%s")', options.adbPath)
    }

    if (options.idleDeviceReconnect > 0) {
        log.info('Idle devices will be reconnected every %s minute(s)', options.idleDeviceReconnect)
    }

    tracker.on('recovery-start', (device, info) => {
        diagnostics.record(device.serial, 'recovering', `Recovery attempt ${info.attempt} started`)
    })

    tracker.on('recovery', (device, info) => {
        diagnostics.record(device.serial, info.ok ? 'starting' : 'waiting',
            `Recovery attempt ${info.attempt}: ${info.ok ? 'transport restored' : 'failed'}`, undefined, info.nextRetryAt)
        log.info('Device "%s" recovery [state: %s, attempt: %s, ok: %s, next_retry: %s]',
            device.serial, device.type, info.attempt, info.ok,
            info.nextRetryAt === null ? 'none' : new Date(info.nextRetryAt).toISOString())
    })

    tracker.on('idle-reconnect', (device, info) => {
        log.info(
            `Reconnected idle device "${device.serial}" after ${
                Math.floor(info.idleMs / 60_000)
            } minute(s) [ok: ${info.ok}]`
        )
    })

    tracker.on('healthcheck', async(stats) => {
        log.info('Healthcheck [OK: %s, BAD: %s]', stats.ok, stats.bad)

        const stuckProcesses = processManager.checkHealth()
        for (const serial of stuckProcesses) {
            log.error('Restarting stuck worker "%s"', serial)
            diagnostics.record(serial, 'starting', 'Worker startup timed out', 'worker_timeout')

            try {
                if (await remoteDevices.deviceLost(serial, 'stuck')) {
                    continue
                }

                if (tracker.getDevice(serial)) {
                    await stopWorker(serial)
                    const device = tracker.getDevice(serial)
                    if (device?.type === 'device') {
                        await startDeviceWork(device)
                    }
                }
            }
            catch (err) {
                log.error('Error restarting stuck worker "%s": %s', serial, err)
            }
        }
    })

    log.info('Tracking devices')

    tracker.on('connect', filterDevice(async(device) => {
        if (processManager.has(device.serial)) {
            log.warn('Device has been connected twice. Skip.')
            return
        }

        log.info('Connected device "%s" [%s]', device.serial, device.type)
        diagnostics.record(device.serial, device.type === 'device' ? 'starting' : 'waiting',
            `ADB: ${device.type}`, device.type === 'device' ? undefined : device.type, null, remoteDevices.has(device.serial))
        const created = await processManager.create(device.serial, device, {
            initialState: 'waiting',
            resourceCount: RESOURCE_ALLOCATION_COUNT // Allocate 2 ports per device
        })

        if (!created) {
            log.error('Failed to create process for device "%s"', device.serial)
            return
        }

        stats()

        if (device.type === 'device') {
            background(log, 'startDeviceWork', startDeviceWork(device))
            return
        }

        // API devices are never reconnected: the manager waits for them and gives up on its own
        if (remoteDevices.has(device.serial)) {
            return
        }

        // Try to reconnect device if it is not available for more than 30
        // seconds. Applies to USB devices too: ADBObserver reconnects those
        // with `reconnect` instead of disconnect/connect.
        const timer = setTimeout(serial => {
            const device = tracker.getDevice(serial)
            if (device && !isOnline(device?.type)) {
                background(log, 'reconnect', device.reconnect())
            }
        }, 30_000, device.serial)

        processManager.setTimer(device.serial, timer)
    }))

    tracker.on('update', filterDevice(async(device, oldType) => {
        log.info('Device "%s" is now "%s" (was "%s")', device.serial, device.type, oldType)

        diagnostics.record(device.serial, device.type === 'device' ? 'starting' : 'waiting',
            `ADB: ${oldType} → ${device.type}`, device.type === 'device' ? undefined : device.type)
        if (device.type !== 'device') {
            // API devices get a while to come back, then they are disconnected
            remoteDevices.deviceOffline(device.serial, device.type)

            // Device went offline - stop worker but keep it in waiting state
            log.info('Device "%s" went offline [%s]', device.serial, device.type)

            const managedProcess = processManager.get(device.serial)
            if (managedProcess && managedProcess.state !== 'waiting') {
                try {
                    await stopWorker(device.serial)
                }
                catch (err) {
                    log.error('Error stopping device worker "%s": %s', device.serial, err)
                }

                // Set back to waiting state (keep process and ports allocated)
                processManager.setState(device.serial, 'waiting')
            }
            return
        }

        const managedProcess = processManager.get(device.serial)
        if (device.type === 'device' && managedProcess?.state !== 'running') {
            // Immediately cancel device unreachable timeout
            processManager.clearTimer(device.serial)

            background(log, 'startDeviceWork', startDeviceWork(device))
        }
    }))

    tracker.on('stuck', async(device, health) => {
        diagnostics.record(device.serial, 'waiting', `${health.attempts} health checks failed`, 'healthcheck_failed')
        if (await remoteDevices.deviceLost(device.serial, 'stuck')) {
            return
        }

        if (!processManager.has(device.serial)) {
            log.warn('Device %s is stuck, but process is not running', device.serial)
            return
        }

        log.warn(
            'Device %s is stuck [attempts: %s, first_healthcheck: %s, last_healthcheck: %s]',
            device.serial,
            health.attempts,
            new Date(health.firstFailureTime).toISOString(),
            new Date(health.lastAttemptTime).toISOString()
        )

        await stopWorker(device.serial)
    })

    tracker.on('disconnect', filterDevice(async(device) => {
        diagnostics.record(device.serial, 'disconnected', 'Device disappeared from ADB', 'connection_lost')
        log.info('Device is disconnected "%s" [%s]', device.serial, device.type)

        if (await remoteDevices.deviceLost(device.serial, 'connection_lost')) {
            return
        }

        if (!processManager.has(device.serial)) {
            log.warn(
                'Device is disconnected, but process is not running %s',
                device.isStuck ? '[Device got stuck earlier]' : ''
            )
            return
        }

        await removeWorker(device.serial)
    }))

    tracker.on('error', err => {
        log.error('ADBObserver error: %s', err?.message)
    })

    tracker.start()

    const manualRetries = new Set<string>()
    const control = createProviderControl(options.name, selectedProcessorEndpoint, async(serial, retry) => {
        const diagnostic = diagnostics.get(serial)
        if (!diagnostic) {throw new Error('No diagnostics recorded for this device')}
        const device = tracker.getDevice(serial)
        let blocked: string | null = null
        if (tracker.isBusy(serial)) {blocked = 'Device is in use'}
        else if (remoteDevices.has(serial) || diagnostic.externallyManaged) {blocked = 'Connection is managed by the provider API'}
        else if (!device && !serial.includes(':')) {blocked = 'Device is absent from ADB; check its connection'}
        else if (device && ['unauthorized', 'bootloader', 'recovery', 'sideload'].includes(device.type)) {
            blocked = 'Authorize the device or leave boot mode first'
        }
        else if (device && device.type !== 'device' && !serial.includes(':')) {blocked = 'USB transport is offline; check the cable'}
        const inProgress = manualRetries.has(serial) || diagnostic.status === 'recovering'
        if (retry) {
            if (inProgress) {throw new Error('Recovery is already running')}
            if (blocked) {throw new Error(blocked)}
            manualRetries.add(serial)
            diagnostics.record(serial, 'recovering', 'Manual recovery requested')
            // Accept immediately; the diagnostics request must not time out during reconnect.
            void (async() => {
                try {
                    if (device) {
                        const ok = await device.reconnect()
                        if (!ok) {throw new Error('ADB transport did not recover')}
                        if (tracker.isBusy(serial)) {throw new Error('Device is in use')}
                        await stopWorker(serial)
                        await startDeviceWork(device)
                    }
                    else {
                        // Only previously observed, locally managed TCP devices can reach here.
                        const target = serial.match(/^(\[.*\]|[^:]+):(\d+)$/)
                        if (!target) {throw new Error('Invalid device address')}
                        await tracker.connect(target[1], Number(target[2]))
                        await tracker.refresh()
                        if (tracker.getDevice(serial)?.type !== 'device') {throw new Error('ADB transport did not recover')}
                    }
                    diagnostics.record(serial, processManager.get(serial)?.state === 'running' ? 'ready' : 'starting', 'Manual recovery restored the transport')
                }
                catch (err: unknown) {
                    diagnostics.record(serial, 'waiting', formatCaughtError(err) || 'Manual recovery failed')
                }
                finally {manualRetries.delete(serial)}
            })()
        }
        return {diagnostics: {...diagnostic, canRetry: !blocked && !inProgress && !manualRetries.has(serial),
            retryBlockedReason: blocked, inProgress: inProgress || manualRetries.has(serial)}}
    })

    if (options.emulators) {
        log.info('Starting %s emulator(s): %s', String(options.emulators.serials.length), options.emulators.serials.join(', '))
        options.emulators.start()
    }

    const api = options.api && createProviderApi({
        host: options.api.host,
        port: options.api.port,
        token: options.api.token,
        providerName: options.name,
        devices: remoteDevices,
        workers: remoteWorkers
    })

    if (api) {
        try {
            await api.listen()
        }
        catch (err: unknown) {
            log.fatal('Unable to start provider API: %s', formatCaughtError(err) || err)
            lifecycle.fatal()
            return undefined
        }
    }

    const shutdown = async() => {
        // Clear timers
        clearTimeout(statsTimer)

        await control.close()
        await api?.close()
        await remoteDevices.shutdown()
        await remoteWorkers?.shutdown()
        options.emulators?.stop()

        stats(false)
        tracker.destroy()

        // Clean up all processes
        await processManager.cleanup()
    }

    // Both the lifecycle and the caller may ask; shut down once
    let stopping: Promise<void> | undefined
    const stop = () => {
        stopping ??= shutdown()
        return stopping
    }

    lifecycle.observe(stop)

    return {stop}
}
