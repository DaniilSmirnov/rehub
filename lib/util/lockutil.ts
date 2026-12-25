import type { Response } from 'express'
import AllModel from '../db/models/all/index.js'
import type { DeviceDocument } from '../db/documents.js'
import { UserDocument } from '../db/documents.ts'
import * as apiutil from './apiutil.js'

export const unlockDevice = function(lock: { user?: UserDocument; device?: DeviceDocument }) {
    if (lock.device) {
        AllModel.unlockDevice(lock.device.serial)
    }
}
export const lockUser = function(email: string, res: Response, lock: {user?: UserDocument; device?: DeviceDocument}) {
    return AllModel.lockUser(email)
        .then(function(stats) {
            return apiutil.computeStats(res, stats, 'user', lock)
        })
}
export const unlockUser = (lock: {user?: UserDocument | null}) => {
    if (lock.user) {return AllModel.unlockUser(lock.user.email)}
}

export const lockGenericDevice = (req: import('../units/api/types.js').ApiRequest, res: Response, lock: {user?: UserDocument; device?: DeviceDocument}, lockDevice: typeof AllModel.lockDeviceByCurrent) => {
    return lockDevice(req.user.groups.subscribed,

        req.hasOwnProperty('body') ? req.body.serial : req.query.serial)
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
