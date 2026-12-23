import type {Request, Response} from 'express'
import * as apiutil from '../../../util/apiutil.js'
import dbapi from '../../../db/api.js'
import {getUsageReport} from '../../../db/usage-stats.js'
import {DEFAULT_PERIOD_DAYS, parsePeriod, type Period} from '../helpers/period.js'

export function writeStats(req: Request, res: Response) {
    const user = (req as any).user
    const serial = (req.query.serial ?? req.body?.serial) as string | undefined
    const action = (req.query.action ?? req.body?.action) as string | undefined
    // Kept apart from the device_* events that usage statistics are built from
    dbapi.sendEvent('custom', {action}, {deviceSerial: serial ?? null, userEmail: user.email, groupId: null}, Date.now())
        .then(() => {
            apiutil.respond(res, 200, 'Saved')
        })
        .catch(() => {
            apiutil.internalError(res, 'Failed to write stats')
        })
}

export async function getUsageStats(req: Request, res: Response) {
    // The admin tag is enforced by the security handler for access tokens only
    if ((req as any).user?.privilege !== apiutil.ADMIN) {
        return apiutil.respond(res, 403, 'Forbidden: privileged operation (admin)')
    }
    const period = parsePeriod(req.query, Date.now(), DEFAULT_PERIOD_DAYS)
    if (typeof period === 'string') {
        return apiutil.respond(res, 400, `Bad Request: ${period}`)
    }
    try {
        const {from, to} = period as Period
        const report = await getUsageReport(from, to)
        return apiutil.respond(res, 200, 'Usage statistics', report)
    }
    catch (err: any) {
        apiutil.internalError(res, 'Failed to get usage statistics: %s', err?.stack)
    }
}

export default {
    writeStats,
    getUsageStats,
}
