import {errorMessage as formatCaughtError, errorStack as caughtErrorStack} from '../../../../util/validation.js'
import util from 'util'
import syrup from '@devicefarmer/stf-syrup'
import {Utils} from '@u4/adbkit'
import logger from '../../../../util/logger.js'
import wireutil from '../../../../wire/util.js'
import adb from '../../support/adb.js'
import router from '../../../base-device/support/router.js'
import transport from '../../../base-device/support/transport.js'
import storage from '../../../base-device/support/storage.js'
import minicap from '../../resources/minicap.js'
import display from '../util/display.js'
import {ScreenCaptureMessage} from '../../../../wire/wire.js'


interface Screenshot {
    file: string
    contentType: string
    extension: string
}

export default syrup.serial()
    .dependency(adb)
    .dependency(router)
    .dependency(transport)
    .dependency(storage)
    .dependency(minicap)
    .dependency(display)
    .define((options, adb, router, transport, storage, minicap, display) => {
        const log = logger.createLogger('device:plugins:screen:capture')
        const device = () => adb.getDevice(options.serial)

        const projectionFormat = () => {
            const {width, height, rotation} = display.properties
            return util.format('%dx%d@%dx%d/%d', width, height, width, height, rotation)
        }

        // screencap ships with Android 4.0+ and works whatever streams the
        // screen (minicap or scrcpy). minicap covers older devices.
        const screencap = async(): Promise<Screenshot> => {
            const file = `/data/local/tmp/rehub-screenshot-${Date.now()}.png`
            await device().shell(['screencap', '-p', file]).then(Utils.readAll)
            return {file, contentType: 'image/png', extension: 'png'}
        }

        const minicapCapture = async(): Promise<Screenshot> => {
            const file = `/data/local/tmp/minicap_${Date.now()}.jpg`
            await minicap.run('minicap-apk', util.format('-P %s -s >%s', projectionFormat(), file))
                .then(Utils.readAll)
            return {file, contentType: 'image/jpeg', extension: 'jpg'}
        }

        const pullAndStore = async(shot: Screenshot, jwt: string) => {
            try {
                const stats = await device().stat(shot.file)
                if (!stats.size) {
                    throw new Error('Empty screenshot; possibly secure screen?')
                }
                const transfer = await device().pull(shot.file)
                return await storage.store('image', transfer, {
                    filename: `${options.serial}_${Date.now()}.${shot.extension}`,
                    contentType: shot.contentType,
                    knownLength: stats.size,
                    jwt
                })
            }
            finally {
                await device().shell(['rm', '-f', shot.file]).then(Utils.readAll).catch(() => {})
            }
        }

        const capture = async(jwt: string) => {
            try {
                return await pullAndStore(await screencap(), jwt)
            }
            catch (err: unknown) {
                log.warn('screencap failed, falling back to minicap: %s', formatCaughtError(err))
                return pullAndStore(await minicapCapture(), jwt)
            }
        }

        router.on(ScreenCaptureMessage, (channel: string, message: ScreenCaptureMessage) => {
            const reply = wireutil.reply(options.serial)
            capture(message.jwt)
                .then((file) => {
                    transport.send([channel, reply.okay('success', file)])
                })
                .catch((err: unknown) => {
                    log.error('Screen capture failed: %s', caughtErrorStack(err))
                    transport.send([channel, reply.fail(formatCaughtError(err))])
                })
        })

        return {capture}
    })
