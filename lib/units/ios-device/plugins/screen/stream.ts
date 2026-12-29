import {requireOptions} from '../../../../types/device-options.js'
import {errorMessage as formatCaughtError} from '../../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import MjpegConsumer from 'mjpeg-consumer'
import http from 'node:http'
import { Writable } from 'stream'
import {WebSocket, WebSocketServer} from 'ws'
import { NoGroupError } from '../../../../util/grouputil.js'
import { decode } from '../../../../util/jwtutil.js'
import {createTokenLiveness} from '../../../../util/token-liveness.js'
import logger from '../../../../util/logger.js'
import {background} from '../../../../util/background.js'
import { screenRole } from '../../../../util/watchutil.js'
import group from '../../../base-device/plugins/group.js'
import solo from '../../../base-device/plugins/solo.js'
import transport from '../../../base-device/support/transport.js'
import * as iosutil from '../util/iosutil.js'
import wdaClient from '../wda/client.js'
export default syrup.serial()
    .dependency(solo)
    .dependency(wdaClient)
    .dependency(transport)
    .dependency(group)
    .define(function(rawOptions, solo, WdaClient, transport, group) {
        requireOptions(rawOptions, ['screenWsUrlPattern', 'secret', 'wdaHost', 'mjpegPort'])
        const options = rawOptions
        const log = logger.createLogger('device:plugins:screen:stream')
        const wss = new WebSocketServer({port: options.screenPort})
        // Viewers watch one automation lease; any change of owner ends it for them
        const watchers = new Set<WebSocket>()
        const endWatching = () => {
            for (const client of watchers) {client.close(1008, 'Automation finished')}
            watchers.clear()
        }
        group.on('join', endWatching)
        group.on('leave', endWatching)
        if (options.silent) {group.on('leave', () => {
            for (const client of wss.clients) {client.close(1008, 'Device session ended')}
        })}
        const url = iosutil.getUri(options.wdaHost, options.mjpegPort)

        const tokenIsLive = createTokenLiveness(options.storageUrl)
        wss.on('connection', async(ws, req) => {
            // Extract token from WebSocket subprotocols
            const token = ws.protocol.substring('access_token.'.length)
            const user = !!token && decode(token, options.secret)

            // A deleted (revoked) access token must not keep opening the screen
            if (!token || !user || !await tokenIsLive(token, options.secret)) {
                log.warn('WebSocket connection attempt without a valid token from %s', req.socket.remoteAddress)
                ws.send(JSON.stringify({
                    type: 'auth_error',
                    message: 'Authentication token required'
                }))
                ws.close(1008, 'Authentication token required')
                return
            }

            let authed = false
            const tryCheckDeviceGroup = async(fail = false) => {
                try {
                    await new Promise(r => setTimeout(r, 200))

                    await group.get()
                    const role = screenRole(user, options.serial, group.lease())
                    if (!role) {
                        const err = 'Device used by another user'
                        log.warn('WebSocket authentication failed for device %s: $s', options.serial, err)
                        ws.send(JSON.stringify({
                            type: 'auth_error',
                            message: err
                        }))
                        ws.close(1008, 'Authentication failed')
                        return
                    }

                    authed = true
                    if (role === 'watcher') {
                        watchers.add(ws)
                        ws.on('close', () => watchers.delete(ws))
                    }
                    log.info('WebSocket authenticated for device %s as %s', options.serial, role)

                    // Send success message
                    ws.send(JSON.stringify({
                        type: 'auth_success',
                        message: 'Authentication successful'
                    }))
                }
                catch (err: unknown) {
                    if (!fail && err instanceof NoGroupError) {
                        await new Promise(r => setTimeout(r, 1000))
                        return tryCheckDeviceGroup(true)
                    }

                    log.error('WebSocket authentication error for device %s: %s', options.serial, formatCaughtError(err))
                    ws.send(JSON.stringify({
                        type: 'auth_error',
                        message: 'Authentication error'
                    }), () => {})
                    ws.close(1008, 'Authentication error')
                }
            }

            await tryCheckDeviceGroup()
            if (!authed || ws.readyState !== ws.OPEN) {return}

            const stream = new Writable({
                write(chunk, encoding, callback) {
                    if (ws.readyState === ws.OPEN) {
                        ws.send(chunk)
                    }
                    callback()
                }
            })


            const consumer = new MjpegConsumer()

            let frameStream: http.ClientRequest | null = null
            let chain = Promise.resolve()
            let isConnectionAlive = true

            function handleSocketError(err: unknown, message: string) {
                log.error(`${message} %s`, err)
                ws.close()
            }

            /** @returns {Promise<void>} */
            const handleRequestStream = () => {
                return new Promise<void>((resolve, reject) => {
                    setTimeout(() => {
                        if (!isConnectionAlive) { reject(); return }
                        if (frameStream !== null) {
                            frameStream?.destroy()
                        }
                        // WDA serves MJPEG over plain HTTP (iosutil.getUri)
                        frameStream = http.get(url)
                        frameStream.on('response', (response ) => {
                            reject({response, frameStream})
                        })
                        frameStream.on('error', (err ) => {
                            log.debug('Screen stream connection failed: %s', err)
                            // checking for ws connection in order to stop chain promise if connection closed
                            if (isConnectionAlive) {
                                resolve()
                            }
                            else {
                                reject()
                            }
                        })
                    }, 1000)
                })
            }
            const getRequestStream = () => {
                for (let i = 0; i < 10; i++) {
                    chain = chain.then(() => handleRequestStream())
                }
                chain
                    .then(() => handleSocketError({message: 'Connection failed to WDA MJPEG port'}, 'Consumer error'))
                    .catch(async(result) => {
                        if (result) {
                            result.response.pipe(consumer).pipe(stream)
                            // [VD] We can't launch homeBtn otherwise opening in STF corrupt test automation run. Also no sense to execute connect
                            if (!options.silent) {await WdaClient.startSession()}
                            // WdaClient.homeBtn() //no existing session detected so we can press home button to wake up device automatically
                            // override already existing error handler
                            result.frameStream.on('error', function(err: Error) {
                                handleSocketError(err, 'frameStream error')
                            })
                        }
                    })
            }

            consumer.on('error', (err: Error) => {
                handleSocketError(err, 'Consumer error')
                frameStream?.destroy()
                // doConnectionToMJPEGStream(fn)
            })
            stream.on('error', () => {
                // handleSocketError(err, 'Stream error ')
                frameStream?.destroy()
            })
            ws.on('error', () => {
                // handleSocketError(err, 'Websocket stream error ')
                frameStream?.destroy()
            })
            ws.on('close', async() => {
                if (options.silent) {
                    isConnectionAlive = false
                    frameStream?.destroy()
                    stream.destroy()
                    return
                }
                // @TODO handle close event
                // stream.socket.onclose()
                if (!authed) {
                    return
                }

                frameStream?.destroy()
                const orientation = WdaClient.orientation

                const stoppingSession = async() => {
                    await WdaClient.stopSession()
                    isConnectionAlive = false
                    log.important('ws on close event')
                }

                if (WdaClient.deviceType === 'Apple TV' || orientation === 'PORTRAIT') {
                    return stoppingSession()
                }

                // #770: Reset rotation to Portrait when closing device
                // Ensure that rotation is done, then stop session

                await WdaClient.rotation('PORTRAIT')
                await new Promise(r => setTimeout(r, 2000))
                background(log, 'stoppingSession', stoppingSession())
            })
            ws.on('error', async() => {
                if (options.silent) {
                    isConnectionAlive = false
                    frameStream?.destroy()
                    stream.destroy()
                    return
                }
                // @TODO handle error event
                // stream.socket.onclose()
                if (!authed) {
                    return
                }

                await WdaClient.stopSession()
                isConnectionAlive = false
                log.important('ws on error event')
            })
            getRequestStream()
        })
    })
