import {asError} from '../../util/validation.js'
import {errorMessage as formatCaughtError} from '../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import { WebDriverAgent } from "appium-webdriveragent"
import os from 'os'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import {background} from '../../util/background.js'
import wireutil from "../../wire/util.js"
import { DeviceAbsentMessage,DeviceIosIntroductionMessage,DeviceRegisteredMessage,DeviceStatus,DeviceStatusMessage,ProviderIosMessage } from "../../wire/wire.js"
import group from '../base-device/plugins/group.js'
import heartbeat from '../base-device/plugins/heartbeat.js'
import solo from '../base-device/plugins/solo.js'
import router from '../base-device/support/router.js'
import storage from '../base-device/support/storage.js'
import transport from '../base-device/support/transport.js'
import clipboard from './plugins/clipboard.js'
import devicelog from './plugins/devicelog.js'
import filesystem from './plugins/filesystem.js'
import info from './plugins/info.js'
import install from './plugins/install.js'
import reboot from './plugins/reboot.js'
import remotedebug from './plugins/remotedebug.js'
import stream from './plugins/screen/stream.js'
import wdaClient from './plugins/wda/client.js'
import connect from './plugins/wda/connect.js'
import wda from './plugins/wda/index.js'
import { openPort } from "./redirect-ports.js"
import { mountDeveloperImage,startWdaRunner,type IosBackend,type WdaRunner } from './support/go-ios.js'

interface Options {
    silent?: boolean
    silentAllowedEmail?: string[]
    serial: string
    provider: string
    isSimulator: boolean
    wdaPath: string | null
    wdaHost: string
    wdaPort: number
    mjpegPort: number
    wdaBundleId: string
    publicIp: string,
    endpoints: {
        processor: string[]
    },
    groupTimeout: number
    storageUrl: string
    screenJpegQuality: number
    screenPingInterval: number
    screenPort: number
    screenWsUrlPattern: string
    connectUrlPattern: string
    heartbeatInterval: number
    lockRotation: boolean
    cleanup: boolean
    screenReset: boolean
    deviceName: string
    host: string
    esp32Path: string | null
    secret: string
    connectPort: number
    disableLogsOverWire: boolean
    // xcode (macOS: Xcode + idb) or go-ios (experimental, Linux)
    iosBackend?: IosBackend
    goIosPath?: string
    wdaTestRunnerBundleId?: string
    wdaXctestConfig?: string
}

export default (async(options: Options) => {
    const log = logger.createLogger('ios-device:launch')
    const report = (message: object) => {
        try {process.send?.(message)}
        catch (err: unknown) {log.warn('Unable to report device state: %s', formatCaughtError(err))}
    }
    const fatal = (err?: Error | string): void => {
        report({type: 'device-error', message: err instanceof Error ? err.message : err || 'iOS worker failed'})
        return lifecycle.fatal(asError(err))
    }
    const [stopWDAPortForwarding, stopMJPEGPortForwarding] = options.isSimulator
        ? [async() => {}, async() => {}]
        : await Promise.all([
            openPort(options.wdaPort, options.wdaPort, options.serial, undefined, options.silent),
            openPort(options.mjpegPort, options.mjpegPort, options.serial, undefined, options.silent),
        ])

    const stopPortForwarding = async() => {
        if (options.isSimulator) {return}
        await Promise.all([
            stopWDAPortForwarding(),
            stopMJPEGPortForwarding()
        ])
    }

    const goIos = options.iosBackend === 'go-ios' && !options.isSimulator
    const goIosOptions = {...options, goIosPath: options.goIosPath || 'ios'}
    let wdaRunner: WdaRunner | null = null

    const WDA = goIos ? null : new WebDriverAgent({
        device: {udid: options.serial},
        realDevice: !options.isSimulator,
        wdaRemotePort: options.wdaPort,
        // Simulators use the local port; wdaRemotePort applies only to physical devices.
        wdaLocalPort: options.wdaPort,
        wdaBindingIP: options.silent ? '127.0.0.1' : undefined,
        wdaConnectionTimeout: 60_000,
        wdaLaunchTimeout: 60_000,
        prebuildWDA: true,
        usePrebuiltWDA: false,
        mjpegServerPort: options.mjpegPort,
        usePreinstalledWDA: false,
        allowProvisioningDeviceRegistration: true,
        showXcodeLog: true,
        updatedWDABundleId: options.wdaBundleId
    })

    const quitWDA = async() => {
        await WDA?.quit()
        await wdaRunner?.stop()
    }

    lifecycle.observe(async() => {
        await quitWDA()
        await stopPortForwarding()
    })

    const waitWDA = async(attempts = 100) => {
        try {
            const response = await fetch(`http://${options.wdaHost}:${options.wdaPort}/status`)
            const res = await response.json()
            if (res?.value?.state !== 'success') {
                throw new Error(`WebDriverAgent error: invalid state ${JSON.stringify(res)}`)
            }

            return
        } catch (e) {
            if (--attempts) {
                await new Promise(r => setTimeout(r, 1000))
                return waitWDA(attempts)
            }
            throw e
        }
    }

    // Appium detaches xcodebuild. Keep this standalone worker alive between
    // prebuild completion and WDA startup, before its transport opens any sockets.
    const startupKeepalive = setInterval(() => {}, 1000)
    try {
        // A cached runner may still expose public HTTP/MJPEG listeners.
        if (WDA) {
            if (!options.silent) {await WDA.setupCaching()}
            await WDA.launch(options.provider)
        }
        else {
            await mountDeveloperImage(goIosOptions).catch((err) =>
                log.warn('Developer image not mounted, WDA may fail to start: %s', err.message))
            wdaRunner = startWdaRunner(goIosOptions)
            wdaRunner.process.stderr?.on('data', (data) => log.info('runwda: %s', data.toString().trim()))
            wdaRunner.process.once('exit', (code) => {
                if (!lifecycle.ending) {fatal(new Error(`go-ios runwda exited with code ${code}`))}
            })
        }
        await new Promise(r => setTimeout(r, 5000))
        await waitWDA()
    } catch (e: unknown) {
        await quitWDA()
        await stopPortForwarding()

        fatal(asError(e))
    } finally {
        clearInterval(startupKeepalive)
    }


    return syrup.serial()
        .dependency(heartbeat)
        .dependency(wdaClient)
        .dependency(transport)
        .dependency(solo)
        .dependency(router)
        .define(async(options, heartbeat, wdaClient, transport, solo, router) => {
            const log = logger.createLogger('ios-device')
            log.info('Preparing device options: %s', JSON.stringify(options))

            // Self-register over our own DEALER: the introduction
            // must come from the device so the processor derives
            // presence from the DEALER identity (deviceKey), not
            // from the provider (see MIGRATION-PROGRESS §1.8). The
            // ios-provider no longer speaks the wire protocol.
            const providerName = options.provider ?? os.hostname()
            let regListener: (() => void) | null = null
            let registrationTimer: ReturnType<typeof setTimeout> | undefined
            const waitRegister = Promise.race([
                new Promise<boolean>(resolve =>
                    router.on(DeviceRegisteredMessage, regListener = () => resolve(true))
                ),
                new Promise((_, reject) => {
                    registrationTimer = setTimeout(() => reject(new Error('iOS device registration timed out')), 15000)
                })
            ])
            transport.send([
                wireutil.global,
                wireutil.pack(DeviceIosIntroductionMessage, {
                    serial: options.serial,
                    status: wireutil.toDeviceStatus('device'),
                    provider: ProviderIosMessage.create({
                        channel: solo.channel,
                        name: providerName
                    })
                })
            ])
            try {
                await waitRegister
            } finally {
                clearTimeout(registrationTimer)
                router.removeListener(DeviceRegisteredMessage, regListener!)
            }

            transport.send([
                wireutil.global,
                wireutil.pack(DeviceStatusMessage, {
                    serial: options.serial,
                    status: DeviceStatus.CONNECTING
                })
            ])

            const absentDevice = () =>
                transport.send([
                    wireutil.global,
                    wireutil.pack(DeviceAbsentMessage, { serial: options.serial })
                ])

            let failedWdaChecks = 0
            wdaClient.once('connected', () => {
                heartbeat.on('beat', async() => {
                    if (await wdaClient.healthCheck()) {
                        failedWdaChecks = 0
                        return
                    }

                    if (++failedWdaChecks >= 4) {
                        absentDevice()
                        fatal('WDA request error: unable to get response')
                    }
                })
            })

            return syrup.serial()
                .dependency(info)
                .dependency(wda)
                .dependency(connect)
                .dependency(group)
                .dependency(storage)
                .dependency(devicelog)
                .dependency(stream)
                .dependency(install)
                .dependency(reboot)
                .dependency(clipboard)
                .dependency(remotedebug)
                .dependency(filesystem)
                .define(async(options, info, wda, connect, group) => {
                    try {
                        // one-time session for init additional device info
                        await new Promise<void>(resolve => {
                            wdaClient.once('connected', async() => {
                                await wdaClient.startSession()
                                await wdaClient.stopSession()
                                resolve()
                            })
                            background(log, 'connect', wdaClient.connect())
                        })

                        group.on('join', async() => {
                            report({type: 'device-state', state: 'busy'})
                            const started = await wdaClient.startSession()
                            if (options.silent && !started) {throw new Error('Unable to start WDA session')}
                        })

                        group.on('leave', async() => {
                            report({type: 'device-state', state: 'idle'})
                            await wdaClient.lock()
                            await wdaClient.stopSession()
                        })

                        connect()
                        solo.poke()

                        transport.send([
                            wireutil.global,
                            wireutil.pack(DeviceStatusMessage, {
                                serial: options.serial,
                                status: DeviceStatus.ONLINE
                            })
                        ])

                        if (process.send) {
                            process.send('ready')
                        }
                    }
                    catch (err: unknown) {
                        fatal(asError(err))
                    }
                })
                .consume(options)
        })
        .consume(options)
        .catch((err) => {
            fatal(asError(err))
        })
})
