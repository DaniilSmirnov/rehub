import {errorMessage as formatCaughtError} from '../../../util/validation.js'
import type {Response} from 'express'
import {isRecord} from '../../../util/validation.js'
import * as apiutil from '../../../util/apiutil.js'
import dbapi from '../../../db/api.js'
import {ScreenRecordStartMessage, ScreenRecordStopMessage} from '../../../wire/wire.js'
import type {ApiRequest} from '../types.js'

const STOP_TIMEOUT = 10 * 60 * 1000

// Only the user who holds the device (or an admin) may record it
async function ownedDevice(req: ApiRequest, res: Response) {
    const device = await dbapi.loadDeviceBySerial(req.params.serial)
    if (!device) {
        apiutil.respond(res, 404, 'Not Found (device)')
        return null
    }
    const isOwner = device.owner?.email === req.user.email
    if (!isOwner && req.user.privilege !== apiutil.ADMIN) {
        apiutil.respond(res, 403, 'Forbidden (the device is not yours)')
        return null
    }
    if (!device.present || !device.provider?.name) {
        apiutil.respond(res, 409, 'Conflict (the device is not connected)')
        return null
    }
    return device
}

const failure = (err: unknown) => isRecord(err) && typeof err.data === 'string' && err.data ? err.data : formatCaughtError(err) || 'fail'

export async function startScreenRecording(req: ApiRequest, res: Response) {
    try {
        const device = await ownedDevice(req, res)
        if (!device) {
            return
        }
        await req.options.txmanager.runTransaction(device.provider.name, device.serial, ScreenRecordStartMessage, {
            bitRate: Number(req.body?.bitRate) || undefined,
            maxDuration: Number(req.body?.maxDuration) || undefined,
        }, {timeout: 30000})
        return apiutil.respond(res, 200, 'Recording')
    }
    catch (err: unknown) {
        return apiutil.respond(res, 400, `Unable to start recording: ${failure(err)}`)
    }
}

export async function stopScreenRecording(req: ApiRequest, res: Response) {
    try {
        const device = await ownedDevice(req, res)
        if (!device) {
            return
        }
        const result = await req.options.txmanager.runTransaction(device.provider.name, device.serial, ScreenRecordStopMessage, {
            jwt: req.internalJwt,
        }, {timeout: STOP_TIMEOUT})
        const body = result?.body
        return apiutil.respond(res, 200, 'Recorded', {files: isRecord(body) && Array.isArray(body.files) ? body.files : []})
    }
    catch (err: unknown) {
        return apiutil.respond(res, 400, `Unable to stop recording: ${failure(err)}`)
    }
}

export default {
    startScreenRecording,
    stopScreenRecording,
}
