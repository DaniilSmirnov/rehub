import {requireOptions} from '../../types/device-options.js'
import {errorMessage as formatCaughtError} from '../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import net from 'net'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import wire from '../../wire/index.js'
import wireutil from '../../wire/util.js'
import { DeviceRegisteredMessage } from '../../wire/wire.js'
import group from '../base-device/plugins/group.js'
import heartbeat from '../base-device/plugins/heartbeat.js'
import solo from '../base-device/plugins/solo.js'
import router from '../base-device/support/router.js'
import transport from '../base-device/support/transport.js'
import filesystem from './plugins/filesystem.js'
import identity from './plugins/identity.js'
import launcher from './plugins/launcher.js'
import connect from './plugins/sdb/connect.js'
import sdb from './plugins/sdb/index.js'

const log = logger.createLogger('tizen-device')
const isTcpPortOpen = (host: string, port: number, timeout = 2_000) => new Promise((resolve) => {
    const socket = net.createConnection({host, port, timeout}, () => {
        socket.end()
        resolve(true)
    })
    socket.on('error', () => resolve(false))
    socket.on('timeout', () => {
        socket.destroy()
        resolve(false)
    })
})


export default (async<Options extends import('../../types/device-options.js').DeviceOptions & {provider: string; port: number; connectPort: number}>(options: Options) => syrup.serial()
    .define(async(rawOptions) => {
        requireOptions(rawOptions, ['port', 'connectPort'])
        const options = rawOptions
        log.info('Preparing device')
        if (!await isTcpPortOpen(options.host, options.port)) {
            log.fatal('Error while preparing device: Device is unreachable')
            lifecycle.fatal()
        }

        return syrup.serial()
            .dependency(heartbeat)
            .dependency(solo)
            .dependency(transport)
            .dependency(connect)
            .dependency(router)
            .dependency(sdb)
            .dependency(group)
            .dependency(identity)
            .dependency(launcher)
            .dependency(filesystem)
            .define(async(rawOptions, heartbeat, solo, transport, connect, router, sdb, group, identity, launcher, filesystem) => {
        requireOptions(rawOptions, ['port', 'connectPort'])
        const options = rawOptions
                try {
                    connect()

                    let listener
                    const waitRegister = Promise.race([
                        new Promise(resolve =>
                            router.on(DeviceRegisteredMessage, listener = (...args: unknown[]) => resolve(args))
                        ),
                        new Promise(r => setTimeout(r, 15000))
                    ])

                    if (!await sdb.connect('127.0.0.1', options.connectPort)) {
                        throw new Error('SDB connection failed')
                    }

                    const pingFrequency = options.pingFrequency
                    if (pingFrequency) {
                        let beatCounter = 0
                        heartbeat.on('beat', () => {
                            if (++beatCounter < pingFrequency) {
                                return
                            }
                            beatCounter = 0

                            sdb.ping()
                                .then(res => res ?
                                    log.info('Successfully ping device') :
                                    log.error('Failed ping device')
                                )
                                .catch(err => {
                                    log.fatal('Error while ping device', err)
                                    lifecycle.fatal()
                                })
                        })
                    }

                    await identity.collect()
                    await launcher.start()

                    const status = identity.status === 'offline' ? 'offline' : 'device'

                    transport.send([
                        wireutil.global,
                        wireutil.envelope(new wire.DeviceIntroductionMessage(
                            sdb.serial,
                            wireutil.toDeviceStatus(status),
                            new wire.ProviderMessage(solo.channel, options.provider)
                        ))
                    ])

                    if (!(await waitRegister)) {
                        throw new Error('Waiting device registration timeout')
                    }


                    if (listener) {router.removeListener(DeviceRegisteredMessage.typeName, listener)}
                    listener = null

                    solo.poke()
                    filesystem()

                    if (process.send) {
                        process.send('ready')
                    }
                    log.info('Started')
                }
                catch (err: unknown) {
                    log.fatal(formatCaughtError(err))
                    lifecycle.fatal()
                }
            })
            .consume(options)
    })
    .consume(options)
)
