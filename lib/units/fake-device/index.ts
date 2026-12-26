/**
 * A device with no hardware behind it, for test stacks (test/api).
 *
 * It joins the stack like a real Android device worker (introduction, identity, heartbeats) and
 * answers the commands the REST API sends to devices with success: booking and releasing,
 * remote connect, APK installs, screen recording and, as its provider, connection diagnostics.
 * Nothing is installed or recorded. `--silent` makes it a silent device instead.
 * Never start it next to real devices: it is a test fixture.
 */
import syrup from '@devicefarmer/stf-syrup'
import crypto from 'node:crypto'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import {errorMessage as formatCaughtError} from '../../util/validation.js'
import wireutil from '../../wire/util.js'
import {
    DeviceDisplayMessage,
    DeviceIdentityMessage,
    DeviceIntroductionMessage,
    DevicePhoneMessage,
    DevicePresentMessage,
    DeviceReadyMessage,
    DeviceRegisteredMessage,
    InstallMessage,
    ProbeMessage,
    ScreenRecordStartMessage,
    ScreenRecordStopMessage,
} from '../../wire/wire.js'
import group from '../base-device/plugins/group.js'
import heartbeat from '../base-device/plugins/heartbeat.js'
import connector, {DEVICE_TYPE, type ConnectorPlugin} from '../base-device/support/connector.js'
import router from '../base-device/support/router.js'
import transport from '../base-device/support/transport.js'
import {createProviderControl} from '../provider/control.js'

export interface FakeDeviceOptions {
    serial: string
    provider: string
    publicIp: string
    /** The port its remote connect URL names; nothing listens there */
    connectPort: number
    endpoints: {processor: string[]}
    groupTimeout: number
    heartbeatInterval: number
    model: string
    /** Also answer connection diagnostics as the provider of the device */
    providerControl: boolean
    silent?: boolean
    silentAllowedEmail?: string[]
}

const identity = (options: FakeDeviceOptions) => ({
    serial: options.serial,
    platform: 'Android',
    manufacturer: 'Foo Electronics',
    operator: 'Loss Networks',
    model: options.model,
    version: '13',
    abi: 'arm64-v8a',
    sdk: '33',
    product: options.model,
    cpuPlatform: 'fake',
    openGLESVersion: '3.2',
    marketName: options.model,
    macAddress: '00:00:00:00:00:00',
    ram: '0',
    display: DeviceDisplayMessage.create({
        id: 0, width: 1080, height: 2400, rotation: 0, xdpi: 420, ydpi: 420, fps: 60, density: 2.625,
        secure: true, url: '/404.jpg', size: 6.1,
    }),
    phone: DevicePhoneMessage.create({network: 'LTE'}),
})

export default function(options: FakeDeviceOptions) {
    logger.setGlobalIdentifier(options.serial)
    const log = logger.createLogger('fake-device')

    return syrup.serial<FakeDeviceOptions>()
        .dependency(heartbeat)
        .dependency(transport)
        .dependency(router)
        .dependency(group)
        .dependency(connector)
        .define((options, _heartbeat, transport, router, _group, connector: ConnectorPlugin) => {
            const channel = crypto.createHash('sha1').update(options.serial).digest('base64')
            const reply = wireutil.reply(options.serial)
            const send = (message: Uint8Array) => transport.send([wireutil.global, message])
            const introduce = () => send(wireutil.pack(DeviceIntroductionMessage, {
                serial: options.serial,
                status: wireutil.toDeviceStatus('device'),
                provider: {channel, name: options.provider},
                deviceType: 'Android',
            }))
            const describe = () => send(wireutil.pack(DeviceIdentityMessage, identity(options)))

            router.on(ProbeMessage, describe)
            // The processor stores the introduction first, then the rest may follow
            router.on(DeviceRegisteredMessage, () => {
                describe()
                send(wireutil.pack(DevicePresentMessage, {serial: options.serial}))
                send(wireutil.pack(DeviceReadyMessage, {serial: options.serial, channel}))
            })

            connector.init({
                serial: options.serial,
                deviceType: DEVICE_TYPE.ANDROID,
                handlers: {
                    start: () => `${options.publicIp}:${options.connectPort}`,
                    stop: () => undefined,
                },
            })

            router.on(InstallMessage, (replyTo, message) => {
                log.info('Pretending to install "%s"', message.href)
                transport.send([replyTo, reply.okay('INSTALL_SUCCEEDED')])
            })
            let recording = false
            router.on(ScreenRecordStartMessage, replyTo => {
                recording = true
                transport.send([replyTo, reply.okay('success')])
            })
            router.on(ScreenRecordStopMessage, replyTo => {
                if (!recording) {
                    transport.send([replyTo, reply.fail('The screen is not being recorded')])
                    return
                }
                recording = false
                transport.send([replyTo, reply.okay('success', {files: []})])
            })

            if (options.providerControl) {
                const control = createProviderControl(options.provider, options.endpoints.processor[0],
                    async(serial, retry) => ({
                        diagnostics: {
                            serial, status: retry ? 'retrying' : 'connected', reason: null, nextRetryAt: null,
                            externallyManaged: false, canRetry: true, history: [],
                        },
                    }))
                lifecycle.observe(() => control.close())
            }

            log.info('Fake device %s of provider %s is up', options.serial, options.provider)
            if (process.send) {
                process.send('ready')
            }
            introduce()
        })
        .consume({...options, connectUrl: `${options.publicIp}:${options.connectPort}`})
        .catch((err: unknown) => {
            lifecycle.fatal(err instanceof Error ? err : formatCaughtError(err) ?? String(err))
        })
}
