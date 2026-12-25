import {isRecord} from '../../../util/validation.js'
import {errorDetails} from '../../../util/validation.js'
import type { Response } from 'express'
import dbapi from '../../../db/api.js'
import { DeviceDiagnosticsRequest } from '../../../wire/provider-control.js'
import { PROVIDER_CONTROL_SERIAL } from '../../provider/diagnostics.js'
import type { ApiRequest } from '../types.js'

async function run(req: ApiRequest, res: Response, retry: boolean) {
    if (!req.user?.email) {return res.status(401).json({success: false, description: 'Unauthorized'})}
    if (retry && req.user.privilege !== 'admin') {
        return res.status(403).json({success: false, description: 'Administrator access required'})
    }
    const device = await dbapi.loadDevice(req.user.groups.subscribed, req.params.serial)
    if (!device) {return res.status(404).json({success: false, description: 'Device not found'})}
    if (!device.provider?.name || !['Android', 'iOS'].includes(device.platform)) {
        return res.status(409).json({success: false, description: 'Diagnostics are available for Android and iOS providers'})
    }
    try {
        const result = await req.options.txmanager.runTransaction(device.provider.name, PROVIDER_CONTROL_SERIAL,
            DeviceDiagnosticsRequest, {serial: device.serial, retry}, {timeout: 5000})
        if (!isRecord(result.body)) {throw new Error('Invalid diagnostics response')}
        return res.json({success: true, ...result.body})
    }
    catch (err: unknown) {
        return res.status(errorDetails(err).data ? 409 : 504).json({success: false,
            description: errorDetails(err).data || 'Provider is unavailable or does not support diagnostics'})
    }
}
export const getDeviceDiagnostics = (req: ApiRequest, res: Response) => run(req, res, false)
export const retryDeviceConnection = (req: ApiRequest, res: Response) => run(req, res, true)
