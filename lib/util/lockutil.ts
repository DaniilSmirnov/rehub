import type { Response } from 'express'
import AllModel from '../db/models/all/index.js'
import type { DeviceDocument } from '../db/documents.js'
import { UserDocument } from '../db/documents.ts'
import * as apiutil from './apiutil.js'
import logger from './logger.js'
import {errorMessage} from './validation.js'

const log = logger.createLogger('util:lockutil')

// Unlocking runs in finally blocks: a failure there must not replace the answer the request
// already got, nor escape as an unhandled rejection.
const logUnlockFailure = (what: string) => (err: unknown) => {
    log.error('Unable to unlock %s: %s', what, errorMessage(err))
}

export const unlockDevice = function(lock: { user?: UserDocument; device?: DeviceDocument }) {
    if (lock.device) {
        return AllModel.unlockDevice(lock.device.serial).then(() => undefined, logUnlockFailure(lock.device.serial))
    }
}
export const lockUser = function(email: string, res: Response, lock: {user?: UserDocument; device?: DeviceDocument}) {
    return AllModel.lockUser(email)
        .then(function(stats) {
            return apiutil.computeStats(res, stats, 'user', lock)
        })
}
export const unlockUser = (lock: {user?: UserDocument | null}) => {
    if (lock.user) {
        return AllModel.unlockUser(lock.user.email).then(() => undefined, logUnlockFailure(lock.user.email))
    }
}

export const lockGenericDevice = (req: import('../units/api/types.js').ApiRequest, res: Response, lock: {user?: UserDocument; device?: DeviceDocument}, lockDevice: typeof AllModel.lockDeviceByCurrent, serial: string) => {
    return lockDevice(req.user.groups.subscribed, serial)
        .then(function(stats) {
            return apiutil.computeStats(res, stats, 'device', lock)
        })
}
export default {
    unlockDevice,
    lockUser,
    unlockUser,
    lockGenericDevice
}
