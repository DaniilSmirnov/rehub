import {errorMessage as formatCaughtError} from '../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import {
ConnectGetForwardUrlMessage,
ConnectStartedMessage,
ConnectStartMessage,
ConnectStopMessage,
ConnectStoppedMessage
} from '../../../wire/wire.js'
import { resolveAdbPort } from './processor-config.js'
import router from './router.js'
import transport from './transport.js'

/**
 * @typedef {{
 *     serial: string
 *     deviceType: (typeof DEVICE_TYPE)[keyof typeof DEVICE_TYPE]
 *     storageUrl?: string
 *     urlWithoutAdbPort?: boolean
 *     handlers: {
 *         start: () => unknown
 *         stop: () => unknown
 *     }
 * }} ConnectorInitOptions
 *
 * @typedef {{
 *     started: boolean
 *     init: (opt: ConnectorInitOptions) => void
 *  }} ConnectorPlugin
 * */

export const DEVICE_TYPE = {
    ANDROID: 0,
    IOS: 1,
    TIZEN: 2
}

export default syrup.serial()
    .dependency(router)
    .dependency(transport)
    .define(async(options, router, transport) => {
        const log = logger.createLogger('device:support:connector')
        return /** @type {ConnectorPlugin} */ new (class {
            declare serial: string
            declare reply: { okay(data?: string, body?: string | object): Uint8Array<ArrayBufferLike>; fail(data?: string, body?: string | object): Uint8Array<ArrayBufferLike>; progress(data: string, progress?: number): Uint8Array<ArrayBufferLike>; }
            declare storageUrl: string | undefined
            declare deviceType: number
            declare deviceTypeName: string
            declare urlWithoutAdbPort: boolean | undefined

            started = false
            declare handlers: ConnectorInitOptions['handlers']
            url: string | undefined
            pending = Promise.resolve()

            /** @param {ConnectorInitOptions} opt*/
            init({handlers, serial, storageUrl, deviceType, urlWithoutAdbPort}: ConnectorInitOptions) {
                this.handlers = handlers
                this.serial = serial
                this.reply = wireutil.reply(serial)
                this.storageUrl = storageUrl
                this.deviceType = deviceType
                this.deviceTypeName = Object.keys(DEVICE_TYPE)[this.deviceType]
                this.urlWithoutAdbPort = urlWithoutAdbPort

                router
                    .on(ConnectStartMessage,
                        (channel) => this.start(channel)
                    )
                    .on(ConnectGetForwardUrlMessage,
                        (channel) => this.getUrl(channel)
                    )
                    .on(ConnectStopMessage,
                        (channel) => this.stop(channel)
                    )
            }

            getUrl = async(channel: string) => {
                if (this.started && this.url) {
                    transport.send([
                        channel, this.reply?.okay(this.url)
                    ])
                    return
                }

                return this.start(channel)
            }

            start = (channel: string) => {
                const task = this.pending.then(() => this.startNow(channel))
                this.pending = task.catch(() => {})
                return task
            }

            startNow = async(channel?: string) => {
                try {
                    if (options.silent && this.started) {
                        if (channel) {
                            transport.send([channel, this.reply?.okay(this.url)])
                        }

                        return
                    }
                    if (this.started) {
                        await this.handlers.stop()
                    }
                    const startedUrl = await this.handlers.start()
                    if (startedUrl != null && typeof startedUrl !== 'string') {throw new Error('Invalid remote connect URL')}
                    this.url = startedUrl ?? undefined
                    if (options.silent && !this.url) {
                        this.url = `${options.publicIp}:${options.connectPort}`
                    }

                    if (!options.silent && !options.connectUrl && !options.connectUrlPattern && this.deviceType === DEVICE_TYPE.ANDROID) {
                        const adbPort = await resolveAdbPort(transport)
                        if (adbPort && this.storageUrl) {
                            const baseUrl = this.storageUrl.split('/')[2]?.split(':')
                            this.url = baseUrl[0] + ':' + adbPort.toString()
                        }
                        else if (!this.urlWithoutAdbPort) {
                            this.url = 'unavailable. Contact administrator'
                        }
                    }

                    if (!this.url) {
                        throw new Error('Remote connect URL is not configured')
                    }

                    if (channel) {
                        transport.send([channel, this.reply?.okay(this.url)])
                    }

                    // State events are separate from the transaction reply.
                    transport.send([
                        wireutil.global,
                        wireutil.pack(ConnectStartedMessage, {serial: this.serial, url: this.url})
                    ])

                    this.started = true
                    log.important('Remote Connect Started for %s device "%s" at "%s"', this.deviceTypeName, this.serial, this.url)
                }
                catch (e: unknown) {
                    log.error('Remote Connect for %s device "%s" failed with error: %s', this.deviceTypeName, this.serial, e)
                    await Promise.resolve().then(() => this.handlers.stop()).catch(() => {})
                    this.started = false
                    if (!channel) {
                        throw e
                    }

                    transport.send([channel, this.reply?.fail(formatCaughtError(e) || String(e))])
                }
            }

            stop = (channel?: string) => {
                const task = this.pending.then(() => this.stopNow(channel))
                this.pending = task.catch(() => {})
                return task
            }

            stopNow = async(channel?: string) => {
                try {
                    await this.handlers.stop()
                    this.started = false

                    if (channel) {
                        transport.send([channel, this.reply?.okay()])
                    }

                    // State events are separate from the transaction reply.
                    transport.send([
                        wireutil.global,
                        wireutil.pack(ConnectStoppedMessage, {serial: this.serial})
                    ])

                    log.important('Remote Connect Stopped for device "%s"', this.serial)
                }
                catch (e: unknown) {
                    log.important('Remote Connect Stopping for device "%s" failed: %s', this.serial, e)
                    if (!channel) {
                        throw e
                    }

                    transport.send([channel, this.reply?.fail(formatCaughtError(e) || String(e))])
                }
            }
        })()
    })

export type ConnectorInitOptions = {
    serial: string
    deviceType: (typeof DEVICE_TYPE)[keyof typeof DEVICE_TYPE]
    storageUrl?: string
    urlWithoutAdbPort?: boolean
    handlers: {
        start: () => unknown
        stop: () => unknown
    }
}
export type ConnectorPlugin = {
    started: boolean
    init: (opt: ConnectorInitOptions) => void
 }
