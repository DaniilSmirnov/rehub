import syrup from '@devicefarmer/stf-syrup'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import {spawn, type ChildProcessWithoutNullStreams} from 'child_process'
import logger from '../../../util/logger.js'
import transport from '../../base-device/support/transport.js'
import router from '../../base-device/support/router.js'
import split from 'split'
import group from '../../base-device/plugins/group.js'
import nsyslogParser from 'nsyslog-parser'
import {LogcatStartMessage, LogcatStopMessage, GroupMessage} from '../../../wire/wire.js'
import {syslogArgs} from '../support/go-ios.js'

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
            stream: ChildProcessWithoutNullStreams | null = null

            setChannel(channel) {
                this.channel = channel
            }

            async startLogging(channel) {
                this.killLoggingProcess()
                this.setChannel(channel)
                try {
                    const realGroup = await group.get()

                    const stream = options.iosBackend === 'go-ios' && !options.isSimulator ?
                        spawn(options.goIosPath || 'ios', syslogArgs(options.serial)) :
                        spawn('idb', ['log', '--udid', options.serial])
                    this.stream = stream


                    stream.stdout.pipe(split(/\r*\n\x00*/)).on('data', line => {
                        if (!line || this.stream !== stream) {
                            return
                        }
                        try {
                            const parsed = nsyslogParser(line)
                            const messagestr = parsed.message ?? ''
                            transport.send([
                                realGroup!.group,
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
                        catch (err) {
                            // noop
                        }
                    })

                    stream.stderr.on('data', data => {
                        log.error('stderr from the log stream: %s', data.toString())
                    })

                    stream.on('close', err => {
                        log.warn('Stream is closed %s', err)
                        if (this.stream === stream) {
                            this.killLoggingProcess()
                        }
                    })
                }
                catch (error: any) {
                    log.error('Error starting logging %s', error?.message || error)
                    throw error
                }
            }

            killLoggingProcess() {
                if (this.stream) {
                    this.stream?.kill()
                    this.stream = null
                    this.channel = ''
                }
            }
        }

        const deviceLogger = new DeviceLogger()

        group.on('leave', () => deviceLogger.killLoggingProcess())

        router
            .on(LogcatStartMessage, async function(channel, message) {
                const reply = wireutil.reply(options.serial)
                try {
                    await deviceLogger.startLogging(channel)
                    transport.send([channel, reply.okay('success')])
                }
                catch (error: any) {
                    log.error('Error starting device logs %s', error?.message || error)
                    deviceLogger.killLoggingProcess()
                    transport.send([channel, reply.fail(error?.message || String(error))])
                }
            })
            .on(LogcatStopMessage, function(channel, data) {
                const reply = wireutil.reply(options.serial)
                deviceLogger.killLoggingProcess()
                transport.send([channel, reply.okay('success')])
            })
            .on(GroupMessage, function(channel, data) {
                deviceLogger.channel = channel
            })

        return Promise.resolve()
    })
