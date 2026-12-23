import {errorMessage as formatCaughtError} from '../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import Promise from 'bluebird'
import { spawn } from 'child_process'
import nsyslogParser from 'nsyslog-parser'
import split from 'split'
import logger from '../../../util/logger.js'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import { GroupMessage,LogcatStartMessage,LogcatStopMessage } from '../../../wire/wire.js'
import group from '../../base-device/plugins/group.js'
import router from '../../base-device/support/router.js'
import transport from '../../base-device/support/transport.js'
import { syslogArgs } from '../support/go-ios.js'

export default syrup.serial()
    .dependency(transport)
    .dependency(router)
    .dependency(group)
    .define(async function(options, transport, router, group) {
        const log = logger.createLogger('device:plugins:devicelog')

        class DeviceLogger {
            appOptions = {}
            channel = ''

            /** @type {import('child_process').ChildProcessWithoutNullStreams | null} */
            stream: import('node:child_process').ChildProcessWithoutNullStreams | null = null

            setChannel(channel: string) {
                this.channel = channel
            }

            async startLogging(channel: string) {
                this.killLoggingProcess()
                this.setChannel(channel)
                try {
                    const realGroup = await group.get()

                    const stream = options.iosBackend === 'go-ios' && !options.isSimulator ?
                        spawn(options.goIosPath || 'ios', syslogArgs(options.serial)) :
                        spawn('idb', ['log', '--udid', options.serial])
                    this.stream = stream


                    this.stream.stdout.pipe(split(/\r*\n\x00*/)).on('data', line => {
                        if (!line || this.stream !== stream) {
                            return
                        }
                        try {
                            const parsed = nsyslogParser(line)
                            const messagestr = parsed.message ?? ''
                            transport.send([
                                realGroup?.group || wireutil.global,
                                wireutil.envelope(new wire.DeviceLogcatEntryMessage(
                                    options.serial
                                    , Date.parse(parsed.ts) / 1000
                                    , parseInt(parsed.pid || '0', 10) || 0
                                    , 0
                                    , {
                                        Fatal: 7,
                                        Error: 6,
                                        Warning: 5,
                                        Default: 4,
                                        Activity: 3,
                                        Notice: 2
                                    }[messagestr.substring(1, messagestr.indexOf('>'))] ?? 1
                                    , parsed.appName ?? '*'
                                    , parsed.message || parsed.originalMessage
                                ))
                            ])
                        }
                        catch (_err: unknown) {
                            // noop
                        }
                    })

                    this.stream.stderr.on('data', data => {
                        log.error('stderr from the log stream', data.toString())
                    })

                    this.stream.on('close', err => {
                        log.warn('Stream is closed %s', err)
                        if (this.stream === stream) {
                            this.killLoggingProcess()
                        }
                    })
                }
                catch (error: unknown) {
                    log.error('Error starting logging %s', formatCaughtError(error) || error)
                    throw error
                }
            }

            killLoggingProcess() {
                if (this.stream) {
                    this.stream.kill()
                    this.stream = null
                    this.channel = ''
                }
            }
        }

        const deviceLogger = new DeviceLogger()

        group.on('leave', () => deviceLogger.killLoggingProcess())

        router
            .on(LogcatStartMessage, async function(channel, _message) {
                const reply = wireutil.reply(options.serial)
                try {
                    await deviceLogger.startLogging(channel)
                    transport.send([channel, reply.okay('success')])
                }
                catch (error: unknown) {
                    log.error('Error starting device logs %s', formatCaughtError(error) || error)
                    deviceLogger.killLoggingProcess()
                    transport.send([channel, reply.fail(formatCaughtError(error) || String(error))])
                }
            })
            .on(LogcatStopMessage, function(channel, _data) {
                const reply = wireutil.reply(options.serial)
                deviceLogger.killLoggingProcess()
                transport.send([channel, reply.okay('success')])
            })
            .on(GroupMessage, function(channel, _data) {
                deviceLogger.channel = channel
            })

        return Promise.resolve()
    })
