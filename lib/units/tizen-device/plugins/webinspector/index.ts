import {requireOptions} from '../../../../types/device-options.js'
import {errorMessage as formatCaughtError} from '../../../../util/validation.js'
import logger from '../../../../util/logger.js'
import wireutil from '../../../../wire/util.js'
import group from '../../../base-device/plugins/group.js'
import router from '../../../base-device/support/router.js'
import transport from '../../../base-device/support/transport.js'
import cdp,{ CDPClient } from '../cdp/index.js'

import syrup from '@devicefarmer/stf-syrup'
import _ from 'lodash'
import {WebSocketServer} from 'ws'
import { GetAppAsset,GetAppAssetsList,GetAppHTML,GetAppInspectServerUrl } from "../../../../wire/wire.js"
import urlformat from '../../../base-device/support/urlformat.js'
import MyReplicator from './Replicator.js'
import * as transform from './transform/index.js'

const consoleListeners = new Map()
const replicator = new MyReplicator()
replicator.addTransforms(Object.values(transform))

const inspectServer = (port: number, cdp: CDPClient, log: import('../../../../util/logger.js').Log) =>
    new WebSocketServer({port})
        .on('connection', async(ws, req) => {
            try {
                const {remoteAddress} = req.socket
                log.info('New Inspect Server connection [%s]', remoteAddress)
                const sendHTML = async(retry = true) => {
                    try {
                        ws.send(JSON.stringify({
                            htmlUpdate: await cdp.getHTML()
                        }))
                    }
                    catch (err) {
                        log.error(`Error while send html: ${retry ? '[ RETRY ]' : ''}`, err)
                        if (retry) {
                            return sendHTML(false)
                        }
                    }
                }
                void sendHTML()

                ws.on('message', async(data) => {
                    const response = await cdp.client.Runtime.evaluate({expression: data.toString()})
                        .catch(err => {log.error('Error while evaluate user console script:', err); return undefined})
                    if (!response) {return}
                    const result = response.result

                    const out = Object.keys(result)?.length === 1 && 'type' in result ?
                        result.type : (result?.value || result)

                    ws.send(replicator.encode({
                        method: 'log',
                        timestamp: new Date().toISOString(),
                        data: [out]
                    }), () => {})
                })

                ws.on('close', () => {
                    log.info('Inspect Server connection closed [%s]', remoteAddress)
                    consoleListeners.delete(remoteAddress)
                })

                if (!consoleListeners.has(remoteAddress)) {
                    consoleListeners.set(remoteAddress, (arg: {value?: unknown; type?: string; description?: string}, method: string, timestamp: number) => {
                        if (arg?.value === '--mut--') {
                            void sendHTML()
                            return
                        }

                        ws.send(replicator.encode({
                            method, timestamp,
                            data: [arg],
                        }))
                    })
                }
            }
            catch (err: unknown) {
                log.error('Updates server :', err)
                ws.send(JSON.stringify({error: formatCaughtError(err) || err}))
            }
        })

export default syrup.serial()
    .dependency(transport)
    .dependency(router)
    .dependency(cdp)
    .dependency(group)
    .dependency(urlformat)
    .define((rawOptions, transport, router, cdp, group, urlformat) => {
        requireOptions(rawOptions, ['updWsUrlPattern', 'appInspectPort', 'publicPort'])
        const options = rawOptions
        const log = logger.createLogger('tizen-device:plugins:webinspector')
        const reply = wireutil.reply(options.serial)
        let frameId: string | null = null

        const success = (channel: string, body: string | object | undefined) =>
            transport.send([channel, reply.okay('success', body)])
        const fail = (channel: string, err: unknown) =>
            transport.send([channel, reply.fail('fail', formatCaughtError(err))])

        const getAssetsList = async() => {
            const result = await cdp.getAssetsList()
            if (!frameId) {
                frameId = result.frameId
            }
            return result
        }

        const getAsset = async(url: string) => {
            if (!frameId) {
                await getAssetsList()
            }

            if (!frameId) {throw new Error('No frame is available')}
            return await cdp.getAsset(frameId, url)
        }

        const wsUrl = urlformat(options.updWsUrlPattern, options.publicPort)
        let inspServer: WebSocketServer | null = null

        router
            // TODO: Create download endpoint
            .on(GetAppAsset, (channel, message) => !!inspServer &&
                getAsset(message.url).then(asset =>
                    success(channel, asset)
                ).catch(err =>
                    fail(channel, err)
                ))

            .on(GetAppAssetsList, (channel) => !!inspServer &&
                getAssetsList().then(list =>
                    success(channel, list)
                ).catch(err =>
                    fail(channel, err)
                ))

            .on(GetAppHTML, (channel) => !!inspServer &&
                cdp.getHTML().then(content =>
                    success(channel, {content, base64Encoded: false})
                ).catch(err =>
                    fail(channel, err)
                ))

            .on(GetAppInspectServerUrl, (channel) =>
                !!inspServer && success(channel, wsUrl)
            )

        const plugin = {
            host: '',
            port: 0,
            start: async(port: number, host = options.host) => {
                plugin.host = host
                plugin.port = port

                await plugin.reconnect()

                if (!inspServer) {
                    inspServer = inspectServer(options.publicPort, cdp, log)
                }
            },

            stop: async() => {
                frameId = null
                await new Promise(r => {
                    inspServer?.close(() => r)
                    setTimeout(r, 1000)
                })
                inspServer = null
                await cdp.close()
            },

            reconnect: async() => {
                await cdp.close()
                await cdp.connect(plugin.host, plugin.port)

                const {Runtime} = cdp.client
                Runtime.on('consoleAPICalled', _.debounce((event) => {
                    log.info('Send console output to listeners [ %s ]', event.type)
                    event.args.forEach((arg: {value?: unknown; type?: string; description?: string}) =>
                        consoleListeners.forEach(fn =>
                            fn(arg, event.type, event.timestamp)
                        )
                    )
                }, 200))

                // Observe any mutation and send a specific log message
                Runtime.evaluate({
                    expression:
                        `new MutationObserver((mutations) => {
                            console.log('--mut--');
                        }).observe(document.body, { attributes: true, childList: true, subtree: true });`,
                }).catch((err: unknown) => log.error('Unable to observe page mutations: %s', formatCaughtError(err)))
            },

            get isConnected() {
                return !!inspServer
            }
        }

        group.on('leave', () => plugin.stop())
        return plugin
    })
