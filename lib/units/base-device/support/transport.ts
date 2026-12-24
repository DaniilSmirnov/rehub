import {errorMessage as formatCaughtError} from '../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import os from 'os'
import lifecycle from '../../../util/lifecycle.js'
import logger from '../../../util/logger.js'
import srv from '../../../util/srv.js'
import { DealerSocket } from '../../../util/zmqsocket.js'
import { DeviceTransport } from '../../../wire/device-transport.js'
import { deviceKey } from '../../../wire/frame.js'

const log = logger.createLogger('base-device:support:transport')

export { DeviceTransport } from '../../../wire/device-transport.js'

export interface DeviceTransportOptions {
    serial: string
    provider?: string
    silent?: boolean
    silentAllowedEmail?: string[]
    hideHeader?: boolean
    groupTimeout: number
    endpoints: {
        // processor ROUTER endpoint(s) to connect to (SRV-resolvable).
        processor: string[]
    }
}

export default syrup.serial().define(
    async(options): Promise<DeviceTransport> => {
        const providerName = options.provider ?? os.hostname()
        const routingId = deviceKey(providerName, options.serial)

        const dealer = new DealerSocket({routingId, probeRouter: true})
        try {
            await Promise.all(options.endpoints.processor.map((endpoint: string) =>
                srv.resolve(endpoint).then(records =>
                    srv.attempt(records, record => {
                        log.info('Device "%s" connecting to processor "%s"', routingId, record.url)
                        dealer.connect(record.url)
                        return Promise.resolve(true)
                    })
                )
            ))
        }
        catch (err: unknown) {
            log.fatal('Unable to connect to processor endpoint: %s', formatCaughtError(err) || err)
            lifecycle.fatal()
            throw err
        }

        const transport = new DeviceTransport(dealer, options.silent ? {
            providerName, serial: options.serial, allowedEmails: options.silentAllowedEmail,
            inactivityTimeout: options.groupTimeout, hideHeader: options.hideHeader
        } : undefined)

        lifecycle.observe(() => transport.close())
        return transport
    }
)
