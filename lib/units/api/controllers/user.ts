import {errorMessage as formatCaughtError} from '../../../util/validation.js'
import {errorStack as caughtErrorStack} from '../../../util/validation.js'
import {requireString} from '../types.js'
import * as Sentry from '@sentry/node'
import { Adb } from '@u4/adbkit'
import { Response } from 'express'
import _ from 'lodash'
import dbapi from '../../../db/api.js'
import { encodePublicKey,ownerAdbKeys } from '../../../util/adbkeyutil.js'
import * as apiutil from '../../../util/apiutil.js'
import datautil from '../../../util/datautil.js'
import deviceutil from '../../../util/deviceutil.js'
import * as jwtutil from '../../../util/jwtutil.js'
import * as lockutil from '../../../util/lockutil.js'
import {isTokenScope, scopeOf} from '../../../util/token-scope.js'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import { ConnectStartMessage,ConnectStopMessage,GroupMessage,OwnerMessage,UngroupMessage,UpdateAccessTokenMessage } from '../../../wire/wire.js'
import generateToken from '../helpers/generateToken.js'
import type {DeviceDocument} from '../../../db/documents.js'
import type { ApiRequest } from '../types.js'
let log = logger.createLogger('api:controllers:user')

function getUser(req: ApiRequest, res: Response) {
    // delete req.user.groups.lock
    res.json({
        success: true,
        description: 'User information',
        user: req.user
    })
}

function getUserDevices(req: ApiRequest, res: Response) {
    const fields = req.query.fields
    log.info('Loading user devices')
    dbapi.loadUserDevices(req.user.email)
        .then(list => {
            log.info('Devices list from db - ' + list)
            const deviceList: Partial<DeviceDocument>[] = []
            list.forEach(function(device) {
                datautil.normalize(device, req.user)

                let responseDevice: Partial<DeviceDocument> = device
                if (fields) {
                    responseDevice = _.pick(device, fields.split(','))
                }
                deviceList.push(responseDevice)
            })
            log.info('Devices list after normalization - ' + deviceList)
            res.json({
                success: true,
                description: 'Information about controlled devices',
                devices: deviceList
            })
        })
        .catch(err => {
            log.error('Failed to load device list: %s', err?.stack)
            apiutil.respond(res, 500, 'Failed to load device list')
        })
}

function getUserDeviceBySerial(req: ApiRequest, res: Response) {
    const serial = req.params.serial
    const fields = req.query.fields
    return dbapi.loadDevice(req.user.groups.subscribed, serial)
        .then(function(device) {
            if (!device) {
                return res.status(404).json({
                    success: false,
                    description: 'Device not found'
                })
            }
            datautil.normalize(device, req.user)
            if (!deviceutil.isOwnedByUser(device, req.user)) {
                return res.status(403).json({
                    success: false,
                    description: 'Device is not owned by you'
                })
            }
            let responseDevice: Partial<DeviceDocument> = device
            if (fields) {
                responseDevice = _.pick(device, fields.split(','))
            }
            res.json({
                success: true,
                description: 'Controlled device information',
                device: responseDevice
            })
        })
        .catch(function(err) {
            log.error('Failed to load device \"%s\": %s', req.params.serial, err?.stack)
            apiutil.respond(res, 500, 'Failed to load device', {deviceSerial: req.params.serial})
        })
}

function addUserDevice(req: ApiRequest, res: Response) {
    // The body parser leaves an empty body on every request: POST /user/devices names the device
    // in the body, POST /user/devices/{serial} and POST /users/{email}/devices/{serial} in the path
    const serial: string = req.body?.serial ?? req.params.serial
    const timeout = req.body?.timeout ?? req.query.timeout ?? null
    const lock: {user?: import('../../../db/documents.js').UserDocument; device?: import('../../../db/documents.js').DeviceDocument} = {}
    return lockutil.lockGenericDevice(req, res, lock, dbapi.lockDeviceByCurrent, serial)
        .then(async function(lockingSuccessed) {
            if (lockingSuccessed) {
                const device = lock.device
                if (!device) {throw new Error('Device lock was not acquired')}
                datautil.normalize(device, req.user)
                if (!deviceutil.isAddable(device, req.user)) {
                    return res.status(403).json({
                        success: false,
                        description: 'Device is being used or not available'
                    })
                }
                const usage = 'automation'
                try {
                    await req.options.txmanager.runTransaction(
                        device.provider.name,
                        device.serial,
                        GroupMessage,
                        {
                            owner: OwnerMessage.create({
                                email: req.user.email,
                                name: req.user.name,
                                group: req.user.group
                            }),
                            requirements: wireutil.toDeviceRequirements({
                                serial: {value: serial, match: 'exact'}
                            }),
                            usage,
                            timeout: timeout || undefined,
                            // Absent for a user who never added an ADB key
                            ...ownerAdbKeys(req.user.adbKeys)
                        }
                    )
                    log.info(device.serial + ' added to user group ' + req.user.email)
                    return res.json({
                        success: true,
                        description: 'Device successfully added'
                    })
                }
                catch (err: unknown) {
                    log.error('Failed to add device "%s" to user group %s: %s', device.serial, req.user.email, formatCaughtError(err) ?? err)
                    return apiutil.respond(res, 504, 'Device is not responding')
                }
            }
            return false
        })
        .catch(function(err) {
            apiutil.internalError(res, `Failed to take control of ${serial} device: `, err.stack)
        })
        .finally(function() {
            void lockutil.unlockDevice(lock)
        })
}

function deleteUserDeviceBySerial(req: ApiRequest, res: Response) {
    const isInternal = req.isInternal
    let serial
    if (isInternal) {
        serial = requireString(req.serial, 'serial')
    }
    else {
        serial = req.params.serial
    }
    return dbapi.loadDevice(req.user.groups.subscribed, serial)
        .then(async function(device) {
            if (!device) {
                if (isInternal) {
                    return false
                }
                else {
                    return res.status(404).json({
                        success: false,
                        description: 'Device not found'
                    })
                }
            }
            datautil.normalize(device, req.user)
            if (!deviceutil.isOwnedByUser(device, req.user)) {
                Sentry.addBreadcrumb({
                    data: {device, user: req.user},
                    message: 'This device is not owned by this user.',
                    level: 'warning',
                    type: 'default'
                })
                if (isInternal) {
                    return false
                }
                else {
                    Sentry.captureMessage('403 someone tried to release somebody elses device')
                    return res.status(403).json({
                        success: false,
                        description: 'Releasing this device is not possible as it does not belong to you'
                    })
                }
            }

            try {
                await req.options.txmanager.runTransaction(
                    device.provider.name,
                    device.serial,
                    UngroupMessage,
                    {
                        requirements: wireutil.toDeviceRequirements({
                            serial: {value: serial, match: 'exact'}
                        })
                    }
                )
            }
            catch (err: unknown) {
                log.error('Failed to release device "%s": %s', serial, formatCaughtError(err) ?? err)
                return isInternal ? false : apiutil.respond(res, 504, 'Device is not responding')
            }

            // An internal call releases the devices of another request, which answers on its own
            if (isInternal) {
                return true
            }
            return res.json({
                success: true,
                description: 'Device successfully removed'
            })
        })
        .catch(function(err) {
            let errSerial
            if (isInternal) {
                errSerial = req.serial
            }
            else {
                errSerial = req.params.serial
            }
            log.error('Failed to load device \"%s\": %s', errSerial, err?.stack)
            if (isInternal) {
                return false
            }
            else {
                apiutil.respond(res, 500, 'Internal Server Error' + (err.message ? `: ${err.message}` : ''))
            }
        })
}

function remoteConnectUserDeviceBySerial(req: ApiRequest, res: Response) {
    let serial = req.params.serial
    return dbapi.loadDevice(req.user.groups.subscribed, serial)
        .then(async function(device) {
            if (!device) {
                return res.status(404).json({
                    success: false,
                    description: 'Device not found'
                })
            }
            datautil.normalize(device, req.user)
            if (!deviceutil.isOwnedByUser(device, req.user)) {
                return res.status(403).json({
                    success: false,
                    description: 'Device is not owned by you or is not available'
                })
            }
            try {
                const result = await req.options.txmanager.runTransaction(
                    device.provider.name,
                    device.serial,
                    ConnectStartMessage,
                    {}
                )
                return res.json({
                    success: true,
                    description: 'Remote connection is enabled',
                    remoteConnectUrl: result.data
                })
            }
            catch (_err: unknown) {
                return apiutil.respond(res, 504, 'Device is not responding')
            }
        })
        .catch(function(err) {
            log.error('Failed to load device \"%s\": %s', req.params.serial, err?.stack)
            apiutil.respond(res, 500, 'Internal Server Error')
        })
}

function remoteDisconnectUserDeviceBySerial(req: ApiRequest, res: Response) {
    const isInternal = req.isInternal
    let serial
    if (isInternal) {
        serial = requireString(req.serial, 'serial')
    }
    else {
        serial = req.params.serial
    }
    return dbapi.loadDevice(req.user.groups.subscribed, serial)
        .then(async function(device) {
            if (!device) {
                if (isInternal) {
                    return false
                }
                else {
                    return res.status(404).json({
                        success: false,
                        description: 'Device not found'
                    })
                }
            }
            datautil.normalize(device, req.user)
            if (!deviceutil.isOwnedByUser(device, req.user)) {
                if (isInternal) {
                    return false
                }
                else {
                    return res.status(403).json({
                        success: false,
                        description: 'Device is not owned by you or is not available'
                    })
                }
            }
            try {
                await req.options.txmanager.runTransaction(
                    device.provider.name,
                    device.serial,
                    ConnectStopMessage,
                    {}
                )
                if (isInternal) {
                    return true
                }
                return res.json({
                    success: true,
                    description: 'Device remote disconnected successfully'
                })
            }
            catch (_err: unknown) {
                if (isInternal) {
                    return false
                }
                return apiutil.respond(res, 504, 'Device is not responding')
            }
        })
        .catch(function(err) {
            let errSerial
            if (isInternal) {
                errSerial = req.serial
            }
            else {
                errSerial = req.params.serial
            }
            log.error('Failed to load device \"%s\": %s', errSerial, err?.stack)
            Sentry.captureMessage(`Failed to load device ${errSerial}`)
            apiutil.respond(res, 500, 'Failed to load device', {deviceSerial: errSerial})
        })
}

function getUserAccessTokens(req: ApiRequest, res: Response) {
    return dbapi.loadAccessTokens(req.user.email)
        .then(function(list) {
            res.json({
                success: true,
                titles: list.map(token => token.title)
            })
        })
        .catch(function(err) {
            log.error('Failed to load tokens: %s', err?.stack)
            apiutil.respond(res, 500, 'Internal Server Error')
        })
}

async function addAdbPublicKey(req: ApiRequest, res: Response) {
    const data = req.body

    let key
    try {
        key = await Adb.util.parsePublicKey(data?.publickey)
    }
    catch {
        return apiutil.respond(res, 400, 'Invalid ADB public key')
    }

    try {
        // Adding a key the user already has changes nothing
        await dbapi.insertUserAdbKey(req.user.email, {
            title: data.title || key.comment,
            fingerprint: key.fingerprint,
            publicKey: encodePublicKey(key)
        })
        res.json({
            success: true,
            fingerprint: key.fingerprint
        })
    }
    catch (err: unknown) {
        log.error('Failed to insert a new ADB key fingerprint: ', caughtErrorStack(err))
        return apiutil.respond(res, 500, 'Unable to insert the new ADB key fingerprint into the database')
    }
}


function removeAdbPublicKey(req: ApiRequest, res: Response) {
    const fingerprint = req.body.fingerprint
    dbapi.deleteUserAdbKey(req.user.email, fingerprint)
        .then(() => {
        // TODO: check that key was really deleted
            return res.status(200).json({
                success: true,
                message: 'Key with fingerprint ' + fingerprint + ' was deleted'
            })
        })
        .catch(() => {
            return apiutil.respond(res, 500, 'Unable to delete key from database')
        })
}

async function getAccessToken(req: ApiRequest, res: Response) {
    const id = req.params.id

    try {
        let token = await dbapi.loadAccessTokenByJwt(id).catch(() => null)
        if (!token) {
            token = await dbapi.loadAccessTokenById(id)
        }

        if (!token || token.email !== req.user.email) {
            return apiutil.respond(res, 404, 'Not Found (access token)')
        }

        apiutil.respond(res, 200, 'Access Token Information', {
            token: publishToken(req, token)
        })
    }
    catch (err: unknown) {
        apiutil.internalError(res, 'Failed to find access token by id "%s": ', id, caughtErrorStack(err))
    }
}

export function getAccessTokenByTitle(req: ApiRequest, res: Response) {
    const {title} = req.body
    if (!title) {
        apiutil.respond(res, 404, 'Not Found (access token)')
        return
    }
    dbapi.loadAccessTokenByTitle(req.user?.email || '', title).then(function(token) {
        if (!token) {
            apiutil.respond(res, 404, 'Not Found (access token)')
        }
        else {
            apiutil.respond(res, 200, 'Access Token Information', {
                token: publishToken(req, token)
            })
        }
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to find access token by title "%s": ', title, err.stack)
        })
}

// A token as the API shows it, with the scope read from its JWT
const publishToken = (req: ApiRequest, token: import('mongodb').Document) => {
    let payload = null
    try {
        payload = typeof token.jwt === 'string' ? jwtutil.decode(token.jwt, req.options.secret) : null
    }
    catch {
        // An unreadable token is shown without narrowing its scope
    }
    return {...apiutil.publishAccessToken(token), scope: token.scope ?? scopeOf(payload)}
}

function getAccessTokens(req: ApiRequest, res: Response) {
    dbapi.loadAccessTokens(req.user.email).then(async(tokens) => {
        const tokenList = tokens.map(token => publishToken(req, token))
        apiutil.respond(res, 200, 'Access Tokens Information', {tokens: tokenList})
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to get access tokens: ', err.stack)
        })
}

function createAccessToken(req: ApiRequest, res: Response) {
    const title = requireString(req.query.title, 'title')
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'full'
    if (!isTokenScope(scope)) {
        return apiutil.respond(res, 400, `Bad Request (unknown token scope "${scope}")`)
    }
    const token = generateToken(req.user, req.options.secret, Number(req.query.lifetime ?? 0), scope)
    dbapi.saveUserAccessToken(req.user.email, {
        title: title,
        id: token.id,
        jwt: token.jwt,
        expiresAt: token.expiresAt
    })
        .then(function() {
            req.options.transport.sendBroadcast(wireutil.pack(UpdateAccessTokenMessage, {}))
            apiutil.respond(res, 201, 'Created (access token)', {token: publishToken(req, {...token, title})})
        })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to create access token "%s": ', title, err.stack)
        })
}

function deleteAccessTokens(req: ApiRequest, res: Response) {
    dbapi.removeUserAccessTokens(req.user.email).then(function(stats) {

        if (!stats.deletedCount) {
            apiutil.respond(res, 200, 'Unchanged (access tokens)')
        }
        else {
            req.options.transport.sendBroadcast(wireutil.pack(UpdateAccessTokenMessage, {}))
            apiutil.respond(res, 200, 'Deleted (access tokens)')
        }
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to delete access tokens: ', err.stack)
        })
}

function deleteAccessToken(req: ApiRequest, res: Response) {
    const id = req.params.id
    dbapi.loadAccessTokenById(id).then(function(token) {
        if (!token || token.email !== req.user.email) {
            apiutil.respond(res, 404, 'Not Found (access token)')
        }
        else {
            return dbapi.removeAccessToken(id).then(function(stats) {

                if (!stats.deletedCount) {
                    apiutil.respond(res, 404, 'Not Found (access token)')
                }
                else {
                    req.options.transport.sendBroadcast(wireutil.pack(UpdateAccessTokenMessage, {}))
                    apiutil.respond(res, 200, 'Deleted (access token)')
                }
            })
        }
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to delete access token "%s": ', id, err.stack)
        })
}

export { addAdbPublicKey,addUserDevice,addUserDevice as addUserDeviceV2,createAccessToken,deleteAccessToken,deleteAccessTokens,deleteUserDeviceBySerial,getAccessToken,getAccessTokens,getUser,getUserAccessTokens,getUserDeviceBySerial,getUserDevices,remoteConnectUserDeviceBySerial,remoteDisconnectUserDeviceBySerial,removeAdbPublicKey }
export default {
    getUser: getUser,
    getUserDevices: getUserDevices,
    addUserDevice: addUserDevice,
    getUserDeviceBySerial: getUserDeviceBySerial,
    deleteUserDeviceBySerial: deleteUserDeviceBySerial,
    remoteConnectUserDeviceBySerial: remoteConnectUserDeviceBySerial,
    remoteDisconnectUserDeviceBySerial: remoteDisconnectUserDeviceBySerial,
    getUserAccessTokens: getUserAccessTokens,
    addAdbPublicKey: addAdbPublicKey,
    removeAdbPublicKey: removeAdbPublicKey,
    addUserDeviceV2: addUserDevice,
    getAccessTokens: getAccessTokens,
    getAccessToken: getAccessToken,
    getAccessTokenByTitle: getAccessTokenByTitle,
    createAccessToken: createAccessToken,
    deleteAccessToken: deleteAccessToken,
    deleteAccessTokens: deleteAccessTokens
}
