import {errorMessage as formatCaughtError} from '../../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import { Readable } from 'stream'
import logger from '../../../../util/logger.js'
import {background} from '../../../../util/background.js'
import { WireRouter } from '../../../../wire/router.js'
import wireutil from '../../../../wire/util.js'
import {
    BrowserOpenMessage,
    CapabilitiesMessage,
    DashboardOpenMessage,
    KeyDownMessage,
    KeyPressMessage,
    PhysicalIdentifyMessage,
    RotateMessage, RotationEvent,
    ScreenCaptureMessage,
    TapDeviceTreeElement,
    TouchDownMessage,
    TouchMoveMessage,
    TouchUpMessage,
    TypeMessage
} from '../../../../wire/wire.js'
import storage from '../../../base-device/support/storage.js'
import transport from '../../../base-device/support/transport.js'
import { Esp32Touch } from '../touch/esp32touch.js'
import * as iosutil from '../util/iosutil.js'
import wdaClient from './client.js'

export default syrup.serial()
    .dependency(transport)
    .dependency(wdaClient)
    .dependency(storage)
    .define((options, transport, wdaClient, storage) => {
        const log = logger.createLogger('wda:index')

        let cursorDevice: Esp32Touch | null = null
        let cursorIsPaired = false

        if (options.esp32Path) {
            const size = options.deviceInfo?.screenSize
            if (!size) {throw new Error('ESP32 touch requires the device screen size')}
            cursorDevice = new Esp32Touch(size.width, size.height, options.esp32Path)

            cursorDevice.on('paired', () => {
                cursorIsPaired = true
                transport.send([
                    wireutil.global,
                    wireutil.pack(CapabilitiesMessage, {
                        serial: options.serial,
                        hasTouch: true,
                        hasCursor: true
                    })
                ])
            })

            cursorDevice.on('disconnected', () => {
                cursorIsPaired = false
                cursorDevice?.reboot()
                transport.send([
                    wireutil.global,
                    wireutil.pack(CapabilitiesMessage, {
                        serial: options.serial,
                        hasTouch: true,
                        hasCursor: false
                    })
                ])
            })

            cursorDevice.on('ready', () => {
                cursorDevice?.setName((options.deviceName || options.serial))
            })
        }

        const router = new WireRouter()
            .on(KeyPressMessage, async(channel, message) => {
                if (wdaClient.orientation === 'LANDSCAPE' && message.key === 'home') {
                    await wdaClient.rotation('PORTRAIT')
                    await wdaClient.pressButton(message.key)
                    return
                }

                background(log, 'pressButton', wdaClient.pressButton(message.key))
            })
            .on(DashboardOpenMessage, () => {
                background(log, 'pressButton', wdaClient.pressButton('settings'))
            })
            .on(PhysicalIdentifyMessage, (_channel, _message) => {
                background(log, 'pressButton', wdaClient.pressButton('finder'))
            })
            .on(TouchDownMessage, (channel, message) => {
                if(cursorIsPaired) {
                    cursorDevice!.press()
                    return
                }

                wdaClient.touchDown(message)
            })
            .on(TouchMoveMessage, (channel, message) => {
                if(cursorIsPaired) {
                    cursorDevice!.move(message.x, message.y)
                    return
                }

                wdaClient.touchMove(message)
            })
            .on(TouchUpMessage, (_channel, _message) => {
                if(cursorIsPaired) {
                    cursorDevice!.release()
                    return
                }

                background(log, 'touchUp', wdaClient.touchUp())
            })
            .on(TapDeviceTreeElement, (channel, message) => {
                background(log, 'tapDeviceTreeElement', wdaClient.tapDeviceTreeElement(message.label))
            })
            .on(TypeMessage, (channel, message) => {
                if (!message.text) {
                    return
                }

                const key = iosutil.asciiparser(message.text)
                if (key) {
                    background(log, 'typeKey', wdaClient.typeKey(key))
                }
            })
            .on(KeyDownMessage, (channel, message) => {
                if (message.key === 'home') {
                    background(log, 'homeBtn', wdaClient.homeBtn())
                    return
                }

                const key = iosutil.asciiparser(message.key)
                if (key) {
                    background(log, 'typeKey', wdaClient.typeKey(key))
                }
            })
            .on(BrowserOpenMessage, async(channel, message) => {
                const reply = wireutil.reply(options.serial)
                try {
                    await wdaClient.openUrl(message.url)
                    transport.send([channel, reply.okay()])
                }
                catch (err: unknown) { transport.send([channel, reply.fail(formatCaughtError(err) || 'fail')]) }
            })
            .on(RotateMessage, async(channel, message) => {
                const orientation = iosutil.degreesToOrientation(message.rotation)
                await wdaClient.rotation(orientation)

                transport.send([
                    wireutil.global,
                    wireutil.pack(RotationEvent, {
                        serial: options.serial,
                        rotation: message.rotation
                    })
                ])
            })
            .on(ScreenCaptureMessage, async(channel, message) => {
                const reply = wireutil.reply(options.serial)
                try {
                    const response = await wdaClient.screenshot()
                    if (typeof response?.value !== 'string') {throw new Error('Invalid WDA screenshot')}
                    const imageBuffer = Buffer.from(response.value, 'base64')

                    const transfer = Readable.from(imageBuffer)

                    const file = await storage.store('blob', transfer, {
                        filename: `${Date.now()}_${options.serial}_screenshot.png`,
                        contentType: 'image/png',
                        knownLength: imageBuffer.length,
                        jwt: message.jwt
                    })
                    transport.send([channel, reply.okay('success', file)])
                } catch (err: unknown) {
                    log.error('iOS ScreenCaptureMessage error: %s', formatCaughtError(err))
                    transport.send([channel, reply.fail(formatCaughtError(err))])
                }
            })
            .handler()

        wdaClient.on('connected', () => {
            transport.on('message', router)
        })

        wdaClient.on('disconnected', () => {
            transport.removeListener('message', router)
        })

        transport.send([
            wireutil.global,
            wireutil.pack(CapabilitiesMessage, {
                serial: options.serial,
                hasTouch: true,
                hasCursor: false
            })
        ])
    })
