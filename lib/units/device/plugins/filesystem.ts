import syrup from '@devicefarmer/stf-syrup'
import path from 'path'
import { createDictionary } from '../../../util/dictionary.js'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import { FileSystemGetMessage,FileSystemListMessage } from '../../../wire/wire.js'
import router from '../../base-device/support/router.js'
import storage from '../../base-device/support/storage.js'
import transport from '../../base-device/support/transport.js'
import adb from '../support/adb.js'
export default syrup.serial()
    .dependency(adb)
    .dependency(router)
    .dependency(transport)
    .dependency(storage)
    .define(function(options, adb, router, transport, storage) {
        let log = logger.createLogger('device:plugins:filesystem')
        let plugin = createDictionary({
retrieve: function(file: string, jwt: string | undefined) {
            log.info('Retrieving file "%s"', file)
            return adb.getDevice(options.serial).stat(file)
                .then(function(stats) {
                    return adb.getDevice(options.serial).pull(file)
                        .then(function(transfer) {
                            // We may have add new storage plugins for various file types
                            // in the future, and add proper detection for the mimetype.
                            // But for now, let's just use application/octet-stream for
                            // everything like it's 2001.
                            return storage.store('blob', transfer, {
                                filename: path.basename(file),
                                contentType: 'application/octet-stream',
                                knownLength: stats.size,
                                jwt: jwt ?? ''
                            })
                        })
                })
        }
})

        router.on(FileSystemGetMessage, function(channel, message) {
            let reply = wireutil.reply(options.serial)
            plugin.retrieve(message.file, message.jwt)
                .then(function(file) {
                    transport.send([
                        channel,
                        reply.okay('success', file)
                    ])
                })
                .catch(function(err) {
                    log.warn('Unable to retrieve "%s": %s', message.file, err.message)
                    transport.send([
                        channel,
                        reply.fail(err.message)
                    ])
                })
        })
        router.on(FileSystemListMessage, function(channel, message) {
            let reply = wireutil.reply(options.serial)
            adb.getDevice(options.serial).readdir(message.dir)
                .then(function(files) {
                    transport.send([
                        channel,
                        reply.okay('success', files)
                    ])
                })
                .catch(function(err) {
                    log.warn('Unable to list directory "%s": %s', message.dir, err.message)
                    transport.send([
                        channel,
                        reply.fail(err.message)
                    ])
                })
        })
        return plugin
    })
