import type {Request, Response} from 'express'
import * as apiutil from '../../../util/apiutil.js'
import dbapi from '../../../db/api.js'
import {ScreenRecordStartMessage, ScreenRecordStopMessage} from '../../../wire/wire.js'

const STOP_TIMEOUT = 10 * 60 * 1000

// Only the user who holds the device (or an admin) may record it
async function ownedDevice(req: any, res: Response): Promise<any | null> {
    const device: any = await dbapi.loadDeviceBySerial(req.params.serial)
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

const failure = (err: any) => typeof err?.data === 'string' && err.data ? err.data : err?.message || 'fail'

export async function startScreenRecording(req: Request, res: Response) {
    try {
        const device = await ownedDevice(req, res)
        if (!device) {
            return
        }
        await (req as any).options.txmanager.runTransaction(device.provider.name, device.serial, ScreenRecordStartMessage, {
            bitRate: Number(req.body?.bitRate) || undefined,
            maxDuration: Number(req.body?.maxDuration) || undefined,
        }, {timeout: 30000})
        return apiutil.respond(res, 200, 'Recording')
    }
    catch (err: any) {
        return apiutil.respond(res, 400, `Unable to start recording: ${failure(err)}`)
    }
}

export async function stopScreenRecording(req: Request, res: Response) {
    try {
        const device = await ownedDevice(req, res)
        if (!device) {
            return
        }
        const result = await (req as any).options.txmanager.runTransaction(device.provider.name, device.serial, ScreenRecordStopMessage, {
            jwt: (req as any).internalJwt,
        }, {timeout: STOP_TIMEOUT})
        return apiutil.respond(res, 200, 'Recorded', {files: result?.body?.files ?? []})
    }
    catch (err: any) {
        return apiutil.respond(res, 400, `Unable to stop recording: ${failure(err)}`)
    }
}

export default {
    startScreenRecording,
    stopScreenRecording,
}
