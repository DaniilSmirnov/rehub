import {isRecord} from '../../../util/validation.js'
import {parseSilentDeviceState} from '../../../wire/silent-device-state.js'
import {errorDetails} from '../../../util/validation.js'
import type { Response } from 'express'
import { DescribeSilentDevice } from '../../../wire/wire.js'
import type { ApiRequest } from '../types.js'

export const getSilentDevice = async(req: ApiRequest, res: Response) => {
    if (!req.user?.email) {
        return res.status(401).json({success: false, description: 'Unauthorized'})
    }

    const {provider, serial} = req.params
    if (!provider || !serial || provider.includes('\0') || serial.includes('\0')) {
        return res.status(400).json({success: false, description: 'Invalid device address'})
    }

    try {
        const result = await req.options.txmanager.runTransaction(provider, serial, DescribeSilentDevice, {
            actor: {email: req.user.email, name: req.user.name, group: req.user.group ?? '', adbKeys: [], adbPublicKeys: []}
        }, {timeout: 10_000})

        if (!isRecord(result.body)) {throw new Error('Invalid silent device response')}
        return res.json({success: true, device: parseSilentDeviceState(result.body.device)})
    }
    catch (err: unknown) {
        const statuses: Record<string, number> = {forbidden: 403, unauthorized: 401, not_silent: 404}
        const status = statuses[String(errorDetails(err).data)] || 504
        return res.status(status).json({success: false, description: errorDetails(err).data || 'Device did not respond'})
    }
}
