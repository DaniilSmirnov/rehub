import {errorMessage as formatCaughtError, errorStack as caughtErrorStack} from '../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import type {Duplex} from 'node:stream'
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
        const log = logger.createLogger('device:plugins:shell')
        router.on(ShellCommandMessage, async function(channel, message) {
            const reply = wireutil.reply(options.serial)
            log.info('Running shell command "%s"', message.command)
            let stream: Duplex | undefined
            let timer: NodeJS.Timeout | undefined
            let resolveStream: () => void = () => {}
            let rejectStream: (err: Error) => void = () => {}
            const streamDone = new Promise<void>((resolve, reject) => {
                resolveStream = resolve
                rejectStream = reject
            })
            function forceStop() {
                stream?.end()
            }
            function keepAliveListener(_channel: unknown, keepAlive: {timeout?: number}) {
                clearTimeout(timer)
                timer = setTimeout(forceStop, keepAlive.timeout)
            }
            function readableListener() {
                let chunk
                while ((chunk = stream?.read())) {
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
                resolveStream()
            }
            function errorListener(err: Error) {
                rejectStream(err)
            }
            try {
                stream = await adb.getDevice(options.serial).shell(message.command)
                stream.setEncoding('utf8')
                stream.on('readable', readableListener)
                stream.on('end', endListener)
                stream.on('error', errorListener)
                // Keepalives arrive by message TYPE via the router (they are
                // addressed to the device, not to this response channel), so no
                // channel subscription is needed — routing is by deviceKey now.
                router.on(ShellKeepAliveMessage, keepAliveListener)
                timer = setTimeout(forceStop, message.timeout)
                await streamDone
            }
            catch (err: unknown) {
                // Nobody awaits this handler: a rejection escaping it would end the process
                log.error('Shell command "%s" failed: %s', message.command, caughtErrorStack(err))
                transport.send([
                    channel,
                    reply.fail(formatCaughtError(err))
                ])
            }
            finally {
                stream?.removeListener('readable', readableListener)
                stream?.removeListener('end', endListener)
                stream?.removeListener('error', errorListener)
                router.removeListener(ShellKeepAliveMessage, keepAliveListener)
                clearTimeout(timer)
            }
        })
    })
