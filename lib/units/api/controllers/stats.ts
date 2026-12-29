import {errorStack as caughtErrorStack} from '../../../util/validation.js'
import type {Response} from 'express'
import * as apiutil from '../../../util/apiutil.js'
import dbapi from '../../../db/api.js'
import {getUsageReport} from '../../../db/usage-stats.js'
import {DEFAULT_PERIOD_DAYS, parsePeriod, type Period} from '../helpers/period.js'
import type {ApiRequest} from '../types.js'

export function writeStats(req: ApiRequest, res: Response) {
    const user = req.user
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

export async function getUsageStats(req: ApiRequest, res: Response) {
    // The admin tag is enforced by the security handler for access tokens only
    if (req.user?.privilege !== apiutil.ADMIN) {
        return apiutil.respond(res, 403, 'Forbidden: privileged operation (admin)')
    }
    const period = parsePeriod(req.query, Date.now(), DEFAULT_PERIOD_DAYS)
    if (typeof period === 'string') {
        return apiutil.respond(res, 400, `Bad Request: ${period}`)
    }
    const tzOffsetMinutes = req.query.tzOffset === undefined ? 0 : Number(req.query.tzOffset)
    if (!Number.isInteger(tzOffsetMinutes) || Math.abs(tzOffsetMinutes) > 14 * 60) {
        return apiutil.respond(res, 400, 'Bad Request: tzOffset must be whole minutes from -840 to 840')
    }
    try {
        const {from, to} = period as Period
        const report = await getUsageReport(from, to, {tzOffsetMinutes})
        return apiutil.respond(res, 200, 'Usage statistics', {...report})
    }
    catch (err: unknown) {
        apiutil.internalError(res, 'Failed to get usage statistics: %s', caughtErrorStack(err))
    }
}

export default {
    writeStats,
    getUsageStats,
}
