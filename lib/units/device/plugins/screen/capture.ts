import syrup from '@devicefarmer/stf-syrup'
import { Adb } from '@u4/adbkit'
import util from 'util'
import { createDictionary } from '../../../../util/dictionary.js'
import logger from '../../../../util/logger.js'
import wireutil from '../../../../wire/util.js'
import { ScreenCaptureMessage } from '../../../../wire/wire.js'
import router from '../../../base-device/support/router.js'
import storage from '../../../base-device/support/storage.js'
import transport from '../../../base-device/support/transport.js'
import minicap from '../../resources/minicap.js'
import adb from '../../support/adb.js'
import display from '../util/display.js'
export default syrup.serial()
    .dependency(adb)
    .dependency(router)
    .dependency(transport)
    .dependency(storage)
    .dependency(minicap)
    .dependency(display)
    .define(function(options, adb, router, transport, storage, minicap, display) {
        let log = logger.createLogger('device:plugins:screen:capture')
        let plugin = createDictionary({
capture: function(jwt: string) {
            let file = util.format('/data/local/tmp/minicap_%d.jpg', Date.now())
            return minicap.run('minicap-apk', util.format('-P %s -s >%s', projectionFormat(), file))
                .then(Adb.util.readAll)
                .then(function() {
                    return adb.getDevice(options.serial).stat(file)
                })
                .then(function(stats) {
                    if (stats.size === 0) {
                        throw new Error('Empty screenshot; possibly secure screen?')
                    }
                    return adb.getDevice(options.serial).pull(file)
                        .then(function(transfer) {
                            return storage.store('image', transfer, {
                                jwt,
                                filename: util.format('%s.jpg', options.serial),
                                contentType: 'image/jpeg',
                                knownLength: stats.size
                            })
                        })
                })
                .finally(function() {
                    return adb.getDevice(options.serial).shell(['rm', '-f', file])
                        .then(Adb.util.readAll)
                })
        }
})
        function projectionFormat() {
            return util.format('%dx%d@%dx%d/%d', display.properties.width, display.properties.height, display.properties.width, display.properties.height, display.properties.rotation)
        }

        router.on(ScreenCaptureMessage, function(channel, message) {
            let reply = wireutil.reply(options.serial)
            plugin.capture(message.jwt)
                .then(function(file) {
                    transport.send([
                        channel,
                        reply.okay('success', file)
                    ])
                })
                .catch(function(err) {
                    log.error('Screen capture failed', err.stack)
                    transport.send([
                        channel,
                        reply.fail(err.message)
                    ])
                })
        })
        return plugin
    })
