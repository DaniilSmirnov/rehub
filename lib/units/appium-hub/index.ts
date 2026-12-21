import http from 'node:http'
import Adb from '@u4/adbkit'
import logger from '../../util/logger.js'
import lifecycle from '../../util/lifecycle.js'
import {createHub} from './hub.js'
import {RehubClient} from './rehub-client.js'

export interface AppiumHubOptions {
    port: number
    apiUrl: string
    appiumUrl: string
    adbHost: string
    adbPort: number
    systemPortStart: number
    systemPortCount: number
    createTimeout: number
}

export default function(options: AppiumHubOptions) {
    const log = logger.createLogger('appium-hub')
    const adb = Adb.createClient({host: options.adbHost, port: options.adbPort})
    const split = (url: string): [string, number] => {
        const index = url.lastIndexOf(':')
        return [url.slice(0, index), Number(url.slice(index + 1))]
    }

    const hub = createHub(options, {
        rehub: new RehubClient(options.apiUrl),
        adb: {
            connect: async(url) => {
                await adb.connect(...split(url))
            },
            disconnect: async(url) => {
                await adb.disconnect(...split(url))
            },
        },
        log,
    })

    const server = http.createServer(hub.app)
    // A session can wait minutes for Appium to install its server on the device
    server.requestTimeout = 0
    server.listen(options.port, () => {
        log.info('Listening on port %s, Appium at %s', String(options.port), options.appiumUrl)
    })

    lifecycle.observe(async() => {
        server.close()
        await hub.close()
    })
}
