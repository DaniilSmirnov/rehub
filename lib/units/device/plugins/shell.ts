import {errorMessage as formatCaughtError, errorStack as caughtErrorStack} from '../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import Promise from 'bluebird'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import { ShellCommandMessage,ShellKeepAliveMessage } from '../../../wire/wire.js'
import router from '../../base-device/support/router.js'
import transport from '../../base-device/support/transport.js'
import adb from '../support/adb.js'
export default syrup.serial()
    .dependency(adb)
    .dependency(router)
    .dependency(transport)
    .define(function(options, adb, router, transport) {
        let log = logger.createLogger('device:plugins:shell')
        router.on(ShellCommandMessage, async function(channel, message) {
            let reply = wireutil.reply(options.serial)
            log.info('Running shell command "%s"', message.command)
            const stream = await adb.getDevice(options.serial).shell(message.command)
            let resolver = Promise.defer()
            let timer: string|number|NodeJS.Timeout|undefined
            function forceStop() {
                stream.end()
            }
            function keepAliveListener(channel: string, message: { timeout: number|undefined }) {
                clearTimeout(timer)
                timer = setTimeout(forceStop, message.timeout)
            }
            function readableListener() {
                let chunk
                while ((chunk = stream.read())) {
                    transport.send([
                        channel,
                        reply.progress(chunk)
                    ])
                }
            }
            function endListener() {
                transport.send([
                    channel,
                    reply.okay()
                ])
                resolver.resolve()
            }
            function errorListener(err: unknown) {
                resolver.reject(err)
            }
            try {
                stream.setEncoding('utf8')
                stream.on('readable', readableListener)
                stream.on('end', endListener)
                stream.on('error', errorListener)
                // Keepalives arrive by message TYPE via the router (they are
                // addressed to the device, not to this response channel), so no
                // channel subscription is needed — routing is by deviceKey now.
                router.on(ShellKeepAliveMessage, keepAliveListener)
                timer = setTimeout(forceStop, message.timeout)
                return resolver.promise.finally(function() {
                    stream.removeListener('readable', readableListener)
                    stream.removeListener('end', endListener)
                    stream.removeListener('error', errorListener)
                    router.removeListener(ShellKeepAliveMessage, keepAliveListener)
                    clearTimeout(timer)
                })
            }
            catch(err: unknown) {
                log.error('Shell command "%s" failed', message.command, caughtErrorStack(err))
                transport.send([
                    channel,
                    reply.fail(formatCaughtError(err))
                ])
            }
        })
    })
