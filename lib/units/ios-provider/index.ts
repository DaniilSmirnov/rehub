import {isRecord} from '../../util/validation.js'
import {errorMessage as formatCaughtError} from '../../util/validation.js'
import _ from 'lodash'
import { ChildProcess } from 'node:child_process'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import {background} from '../../util/background.js'
import { ProcessManager,ResourcePool } from '../../util/ProcessManager.js'
import srv from '../../util/srv.js'
import { createProviderControl } from '../provider/control.js'
import { DeviceDiagnostics } from '../provider/diagnostics.js'
import IOSObserver from './IOSObserver.js'

// Device-specific context for process management
interface DeviceContext {
    udid: string
    isSimulator: boolean
}

interface ResourceType {
    screenListenPort: number
    screenPort: number
    connectPort: number
    wdaPort: number
}

// Type from @serialport/bindings-interface
interface PortInfo {
    path: string
    manufacturer: string | undefined
    serialNumber: string | undefined
    pnpId: string | undefined
    locationId: string | undefined
    productId: string | undefined
    vendorId: string | undefined
}

type DeviceHandler = (udid: string, simulator: boolean) => unknown

export interface Options {
    name: string
    iosBackend?: 'xcode' | 'go-ios'
    goIosPath?: string
    wdaPorts: number[]
    screenListenPorts: number[]
    screenWsPorts: number[]
    connectPorts: number[]
    usbmuxPath: string
    filter: null | ((serial: string) => boolean)
    screenWsUrlPattern: string
    killTimeout: number
    publicIp: string
    endpoints: {
        // processor ROUTER endpoint(s) — resolved once at startup to fail fast
        // on misconfiguration. Each forked ios-device connects over its own
        // DEALER (identity = deviceKey); the processor derives presence from that.
        processor: string[]
    }
    fork: (serial: string, opts: {
        processorEndpoint: string
        wdaPort: number
        screenPort: number
        screenListenPort: number
        connectPort: number
        isSimulator: boolean
        esp32Path?: string
    }) => ChildProcess
}

export default async (options: Options): Promise<void> => {
    const log = logger.createLogger('ios-provider')
    const diagnostics = new DeviceDiagnostics()
    const busy = new Set<string>()
    const manualRetries = new Set<string>()
    const attempts = new Map<string, number>()
    let stopping = false

    // Startup timeout for device process
    const STARTUP_TIMEOUT_MS = 10 * 60 * 1000
    const BASE_DELAY = 10_000

    // ESP32 touch devices currently handed to a running ios-device, keyed by
    // udid for O(1) release in onCleanup.
    const usedEsp32 = new Map<string, PortInfo>()
    let curEsp32: PortInfo[] = []

    // TODO: refactoring needed
    let espTimer: NodeJS.Timeout | undefined


    // Control and workers must use the same processor for provider routing.
    let selectedProcessorEndpoint: string
    try {
        const records = (await Promise.all(options.endpoints.processor.map(endpoint => srv.resolve(endpoint)))).flat()
        selectedProcessorEndpoint = await srv.attempt(records, record => record.url)
    }
    catch (err: unknown) {
        log.fatal('Unable to resolve processor endpoint: %s', formatCaughtError(err) || err)
        lifecycle.fatal()
        return
    }

    // Resource pool for port allocation
    const portPool = new ResourcePool<ResourceType>(
        options.wdaPorts.map((wdaPort, i) => ({
            screenListenPort: options.screenListenPorts[i],
            connectPort: options.connectPorts[i],
            screenPort: options.screenWsPorts[i],
            wdaPort
    })))

    // Create ProcessManager for device workers
    const processManager = new ProcessManager<DeviceContext, ResourceType>({
        spawn: async(id, context, [resource]) => {
            const attempt = (attempts.get(id) ?? 0) + 1
            attempts.set(id, attempt)
            diagnostics.record(id, 'starting', `Recovery attempt ${attempt} started`)
            log.info('Spawning device process "%s" with ports [%s]', id, Object.values(resource).join(', '))

            const esp32ToUse = _.sample(_.differenceBy(curEsp32, [...usedEsp32.values()], 'path'))
            if (esp32ToUse) {
                usedEsp32.set(id, esp32ToUse)
                log.info(`Using ${esp32ToUse.path} ESP32`)
            }

            return options.fork(id, {
                ...resource,
                processorEndpoint: selectedProcessorEndpoint,
                isSimulator: context.isSimulator,
                esp32Path: esp32ToUse?.path
            })
        },
        onReady: (id) => {
            log.info('iOS Device process "%s" is ready', id)
            diagnostics.record(id, 'ready', 'Worker is ready')
        },
        onError: (id, context, error) => {
            log.error('iOS Device process "%s" error: %s', id, error.message)
            busy.delete(id)
            const previous = diagnostics.get(id)
            diagnostics.record(id, 'waiting', error.message,
                previous?.reason === 'ios_worker_error' ? undefined : 'worker_failed', Date.now() + 2000)
        },
        shouldRestart: (id) => !stopping && iosObserver.hasDevice(id),
        onMessage: (id, context, message: unknown) => {
            if (!isRecord(message)) {return}
            if (message.type === 'device-state') {
                if (message.state === 'busy') {busy.add(id)}
                else if (message.state === 'idle') {busy.delete(id)}
            }
            else if (message.type === 'device-error' && typeof message.message === 'string') {
                diagnostics.record(id, 'waiting', message.message, 'ios_worker_error')
            }
        },
        onCleanup: (id) => {
            busy.delete(id)
            // Release the ESP32 this device held back to the pool.
            // onCleanup runs from ProcessManager.stop() on every removal path.
            const freed = usedEsp32.get(id)
            if (freed) {
                usedEsp32.delete(id)
                log.info(`Released ESP32 ${freed.path} from device "${id}"`)
            }
            // The ios-device's own heartbeat stops when its process dies;
            // the processor reaps it on timeout.
            log.info('iOS device process "%s" cleaned up', id)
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

        log.info(`Providing ${processStats.running.length} of ${processStats.total} iOS device(s); starting: [${
            processStats.starting.join(', ')
        }], waiting: [${
            processStats.waiting.join(', ')
        }]`)

        if (twice) {
            clearTimeout(statsTimer)
            statsTimer = setTimeout(stats, BASE_DELAY, false)
        }
    }

    // Helper for ignoring unwanted devices
    const filterDevice = (listener: DeviceHandler) => (
        (udid: string, simulator: boolean) => {
            if (!udid?.trim()) {
                log.warn('Weird iOS device: "%s"', udid)
                return false
            }
            if (options.filter && !options.filter(udid)) {
                log.info('Filtered out iOS device "%s"', udid)
                return false
            }
            return listener(udid, simulator)
        }
    )

    const removeDevice = async(udid: string) => {
        try {
            log.info('Removing device %s', udid)
            await processManager.remove(udid)
        }
        catch (err) {
            log.error('Error removing device process "%s": %s', udid, err)
        }
    }

    const startDeviceWork = async(udid: string) => {
        if (stopping || !iosObserver.hasDevice(udid)) {return}
        if (!processManager.has(udid)) {return stats(false)}

        const managedProcess = processManager.get(udid)
        if (!managedProcess) {return}

        log.info('Starting work for device "%s"', udid)

        // Start the process (spawn and wait for ready). The ios-device
        // self-registers over its own DEALER once it comes up.
        const started = await processManager.start(udid)

        if (!started) {
            log.error('Failed to start device process [%s]', udid)
            if (!stopping && iosObserver.hasDevice(udid) && processManager.has(udid)) {
                diagnostics.record(udid, 'waiting', 'Worker retry scheduled', undefined, Date.now() + BASE_DELAY)
                processManager.setTimer(udid, setTimeout(() => {void startDeviceWork(udid)}, BASE_DELAY))
            }
            return
        }

        stats()
    }

    const onAttach = filterDevice(
        async(udid, isSimulator) => {
            if (processManager.has(udid)) {
                log.warn('Device has been connected twice. Skip.')
                return
            }

            log.info('Connected device "%s" [%s]', udid, isSimulator ? 'simulator' : 'physical')
            if (stopping) {return}
            diagnostics.record(udid, 'starting', isSimulator ? 'iOS simulator detected' : 'iOS device detected')

            // Create managed process
            const process = await processManager.create(udid, {udid, isSimulator}, {
                initialState: 'waiting',
                resourceCount: 1
            })

            if (!process) {
                log.error('Failed to create process for device "%s"', udid)
                return
            }

            stats()
            background(log, 'startDeviceWork', startDeviceWork(udid))
        }
    )

    const onDetach = filterDevice(
        (udid) => {
            log.info(`Detached device ${udid}`)
            busy.delete(udid)
            attempts.delete(udid)
            diagnostics.record(udid, 'disconnected', 'iOS device is no longer detected', 'ios_disconnected')
            processManager.clearTimer(udid)
            background(log, 'removeDevice', removeDevice(udid))
        }
    )

    // TODO: add option.disallowSimulators (default: false)
    const iosObserver = new IOSObserver(options.iosBackend === 'go-ios' ? options.goIosPath || 'ios' : undefined)
    iosObserver.on('attached', onAttach)
    iosObserver.on('detached', onDetach)
    iosObserver.on('error', err => {
        log.error('iOS discovery failed: %s', err?.message || err)
        const current = processManager.getStats()
        for (const udid of [...current.running, ...current.starting, ...current.waiting]) {
            const diagnostic = diagnostics.get(udid)
            if (diagnostic) {
                diagnostics.record(udid, diagnostic.status, `iOS discovery failed: ${err?.message || err}`,
                    undefined, diagnostic.nextRetryAt)
            }
        }
    })
    iosObserver.listen()

    const retryWorker = async(udid: string) => {
        if (stopping || !iosObserver.hasDevice(udid)) {throw new Error('iOS device is not connected; check USB or start the simulator')}
        if (busy.has(udid)) {throw new Error('Device is in use')}
        await processManager.stop(udid)
        processManager.setState(udid, 'waiting')
        await startDeviceWork(udid)
    }
    const pending = new Set<Promise<void>>()
    const control = createProviderControl(options.name, selectedProcessorEndpoint, async(udid, retry) => {
        const diagnostic = diagnostics.get(udid)
        if (!diagnostic) {throw new Error('No diagnostics recorded for this device')}
        const inProgress = manualRetries.has(udid)
        const blocked = busy.has(udid) ? 'Device is in use' : null
        if (retry) {
            if (stopping) {throw new Error('Provider is stopping')}
            if (blocked) {throw new Error(blocked)}
            if (inProgress) {throw new Error('Recovery is already running')}
            manualRetries.add(udid)
            diagnostics.record(udid, 'recovering', 'Manual recovery requested')
            const task = (async() => {
                try {
                    await iosObserver.refresh()
                    if (!iosObserver.hasDevice(udid)) {throw new Error('iOS device is not connected; check USB or start the simulator')}
                    await retryWorker(udid)
                }
                catch (err: unknown) {
                    diagnostics.record(udid, iosObserver.hasDevice(udid) ? 'waiting' : 'disconnected', formatCaughtError(err) || 'Manual recovery failed')
                }
                finally {manualRetries.delete(udid)}
            })()
            pending.add(task)
            void task.finally(() => pending.delete(task))
        }
        return {diagnostics: {...diagnostic, canRetry: !stopping && !blocked && !manualRetries.has(udid),
            retryBlockedReason: blocked, inProgress: inProgress || manualRetries.has(udid)}}
    })
    const healthTimer = setInterval(() => {
        for (const udid of processManager.checkHealth()) {
            if (stopping || busy.has(udid) || manualRetries.has(udid)) {continue}
            diagnostics.record(udid, 'recovering', 'Worker startup timed out', 'worker_timeout')
            manualRetries.add(udid)
            const task = retryWorker(udid).catch((err) => {
                diagnostics.record(udid, 'waiting', err?.message || 'Recovery failed')
            }).finally(() => manualRetries.delete(udid))
            pending.add(task)
            void task.finally(() => pending.delete(task))
        }
    }, 30_000)
    healthTimer.unref()

    log.info('Listening for devices')

    lifecycle.observe(async() => {
        stopping = true
        iosObserver.stop()
        clearInterval(healthTimer)
        await control.close()
        // Clear timers
        clearTimeout(espTimer)
        clearTimeout(statsTimer)

        stats(false)

        // Clean up all processes
        await processManager.cleanup()
        await Promise.allSettled(pending)
    })
}
