import {errorMessage as formatCaughtError, errorStack as caughtErrorStack} from '../../../util/validation.js'
// A CommonJS package: Node's ESM loader exposes only its default export
import logcat from '@u4/adbkit-logcat'
import type {Reader} from '@u4/adbkit-logcat'
import syrup from '@devicefarmer/stf-syrup'
import lifecycle from '../../../util/lifecycle.js'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import {
DeviceLogcatEntryMessage,
LogcatApplyFiltersMessage,
LogcatStartMessage,
LogcatStopMessage,
} from '../../../wire/wire.js'
import router from '../../base-device/support/router.js'
import transport from '../../base-device/support/transport.js'
import adb from '../support/adb.js'
import group from './group.js'

export default syrup.serial()
    .dependency(adb)
    .dependency(router)
    .dependency(transport)
    .dependency(group)
    .define(function(options, adb, router, transport, group) {
        const log = logger.createLogger('device:plugins:logcat')

        let activeLogcat: Reader | null = null


        function stop(): void {
            if (activeLogcat) {
                log.info('Stopping logcat')
                activeLogcat.end()
                activeLogcat = null
            }
        }

        function reset(filters: Array<{tag: string, priority: number}>): void {
            if (!activeLogcat) {throw new Error('Logcat is not running')}
            activeLogcat.resetFilters()
            if (filters.length) {
                activeLogcat.excludeAll()
                for (const f of filters) {
                    activeLogcat.include(f.tag, f.priority)
                }
            }
        }

        async function start(filters: Array<{tag: string, priority: number}>): Promise<void> {
            const owner = await group.get()
            if (!owner) {
                throw new Error('Device has no owner')
            }
            stop()
            log.info('Starting logcat')
            const reader: unknown = await adb.getDevice(options.serial).openLogcat({clear: true})
            if (!(reader instanceof logcat.Reader)) {throw new Error('Invalid logcat reader')}
            activeLogcat = reader
            activeLogcat.on('entry', (entry: {date: Date; pid: number; tid: number; priority: number; tag: string; message: string}) => {
                try {
                    transport.send([
                        owner.group,
                        wireutil.pack(DeviceLogcatEntryMessage, {
                            serial:   options.serial,
                            date:     entry.date.getTime() / 1000,
                            pid:      entry.pid      >>> 0,
                            tid:      entry.tid      >>> 0,
                            priority: entry.priority >>> 0,
                            tag:      entry.tag,
                            message:  entry.message,
                        }),
                    ])
                } catch (err: unknown) {
                    log.warn('Skipping malformed logcat entry: %s', formatCaughtError(err))
                }
            })
            reset(filters)
        }

        lifecycle.observe(stop)
        group.on('leave', stop)

        router
            .on(LogcatStartMessage, (channel, message) => {
                const reply = wireutil.reply(options.serial)
                start(message.filters)
                    .then(() => transport.send([channel, reply.okay('success')]))
                    .catch((err) => {
                        log.error('Unable to open logcat: %s', err?.stack)
                        transport.send([channel, reply.fail('fail')])
                    })
            })
            .on(LogcatApplyFiltersMessage, (channel, message) => {
                const reply = wireutil.reply(options.serial)
                try {
                    reset(message.filters)
                    transport.send([channel, reply.okay('success')])
                } catch (err: unknown) {
                    log.error('Failed to apply logcat filters: %s', caughtErrorStack(err))
                    transport.send([channel, reply.fail('fail')])
                }
            })
            .on(LogcatStopMessage, (channel) => {
                const reply = wireutil.reply(options.serial)
                try {
                    stop()
                    transport.send([channel, reply.okay('success')])
                } catch (err: unknown) {
                    log.error('Failed to stop logcat: %s', caughtErrorStack(err))
                    transport.send([channel, reply.fail('fail')])
                }
            })
    })
