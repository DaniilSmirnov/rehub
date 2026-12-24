import {errorMessage as formatCaughtError, errorStack as caughtErrorStack} from '../../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import {Utils} from '@u4/adbkit'
import logger from '../../../../util/logger.js'
import wireutil from '../../../../wire/util.js'
import adb from '../../support/adb.js'
import router from '../../../base-device/support/router.js'
import transport from '../../../base-device/support/transport.js'
import storage from '../../../base-device/support/storage.js'
import group from '../group.js'
import {ScreenRecordStartMessage, ScreenRecordStopMessage} from '../../../../wire/wire.js'
import {RecorderError, ScreenRecorder} from '../util/screen-recorder.js'

// Screen recording on request. A recording that is still running when the user releases the
// device is thrown away, so that it never ends up with the next user
export default syrup.serial()
    .dependency(adb)
    .dependency(router)
    .dependency(transport)
    .dependency(storage)
    .dependency(group)
    .define(function(options, adb, router, transport, storage, group) {
        const log = logger.createLogger('device:plugins:screen:record')
        const device = () => adb.getDevice(options.serial)
        let jwt = ''

        const recorder = new ScreenRecorder(options.serial, {
            run: (argv) => device().shell(argv).then(Utils.readAll).then(String),
            upload: async(remotePath, name) => {
                try {
                    const stats = await device().stat(remotePath)
                    if (!stats.size) {
                        throw new Error('empty segment')
                    }
                    const transfer = await device().pull(remotePath)
                    const file = await storage.store('blob', transfer, {
                        filename: name,
                        contentType: 'video/mp4',
                        knownLength: stats.size,
                        jwt,
                    })
                    return {href: file.href, name}
                }
                finally {
                    await device().shell(['rm', '-f', remotePath]).then(Utils.readAll).catch(() => {})
                }
            },
            remove: (remotePath) => device().shell(['rm', '-f', remotePath]).then(Utils.readAll),
            now: () => Date.now(),
            sleep: (ms) => new Promise(resolve => setTimeout(resolve, ms)),
        })

        router.on(ScreenRecordStartMessage, (channel, message) => {
            const reply = wireutil.reply(options.serial)
            try {
                recorder.start({bitRate: message.bitRate, maxDuration: message.maxDuration})
                log.info('Recording the screen')
                transport.send([channel, reply.okay('success')])
            }
            catch (err: unknown) {
                transport.send([channel, reply.fail(formatCaughtError(err) || 'fail')])
            }
        })

        router.on(ScreenRecordStopMessage, async(channel, message) => {
            const reply = wireutil.reply(options.serial)
            jwt = message.jwt
            try {
                const files = await recorder.stop()
                log.info('Recorded %s segment(s)', String(files.length))
                transport.send([channel, reply.okay('success', {files})])
            }
            catch (err: unknown) {
                if (!(err instanceof RecorderError)) {
                    log.error('Screen recording failed: %s', caughtErrorStack(err))
                }
                transport.send([channel, reply.fail(formatCaughtError(err) || 'fail')])
            }
        })

        group.on('leave', () => {
            if (recorder.recording) {
                log.info('Discarding the recording of the released device')
                void recorder.discard()
            }
        })

        return recorder
    })
