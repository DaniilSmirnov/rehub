import {errorStack as caughtErrorStack} from '../../../util/validation.js'
import type {Response} from 'express'
import * as apiutil from '../../../util/apiutil.js'
import dbapi from '../../../db/api.js'
import type {Quarantine} from '../../../util/device-health.js'
import type {ApiRequest} from '../types.js'

const MAX_REASON = 200

const isAdmin = (req: ApiRequest) => req.user?.privilege === apiutil.ADMIN

async function deviceExists(serial: string): Promise<boolean> {
    return !!await dbapi.loadDeviceBySerial(serial)
}

export async function quarantineDevice(req: ApiRequest, res: Response) {
    // The admin tag is enforced by the security handler for access tokens only
    if (!isAdmin(req)) {
        return apiutil.respond(res, 403, 'Forbidden: privileged operation (admin)')
    }
    const serial = req.params.serial
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, MAX_REASON)
        : 'set by an administrator'
    try {
        if (!await deviceExists(serial)) {
            return apiutil.respond(res, 404, 'Not Found (device)')
        }
        const quarantine: Quarantine = {reason, since: new Date(), manual: true, by: req.user.email}
        await dbapi.setDeviceQuarantine(serial, quarantine)
        return apiutil.respond(res, 200, 'Device is in quarantine')
    }
    catch (err: unknown) {
        apiutil.internalError(res, 'Failed to quarantine device: %s', caughtErrorStack(err))
    }
}

export async function releaseDeviceQuarantine(req: ApiRequest, res: Response) {
    if (!isAdmin(req)) {
        return apiutil.respond(res, 403, 'Forbidden: privileged operation (admin)')
    }
    const serial = req.params.serial
    try {
        if (!await deviceExists(serial)) {
            return apiutil.respond(res, 404, 'Not Found (device)')
        }
        await dbapi.setDeviceQuarantine(serial, null)
        return apiutil.respond(res, 200, 'Device is out of quarantine')
    }
    catch (err: unknown) {
        apiutil.internalError(res, 'Failed to release device from quarantine: %s', caughtErrorStack(err))
    }
}

export default {
    quarantineDevice,
    releaseDeviceQuarantine,
}
