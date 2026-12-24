import {errorStack as caughtErrorStack} from '../../../util/validation.js'
import type {Response} from 'express'
import * as apiutil from '../../../util/apiutil.js'
import {queryAudit} from '../../../db/audit.js'
import {parsePeriod} from '../helpers/period.js'
import type {ApiRequest} from '../types.js'

const text = (value: unknown) => typeof value === 'string' && value ? value : undefined
const integer = (value: unknown) => {
    const number = Number(value)
    return value !== undefined && value !== '' && Number.isInteger(number) ? number : undefined
}

export async function getAuditLog(req: ApiRequest, res: Response) {
    // The admin tag is enforced by the security handler for access tokens only
    if (req.user?.privilege !== apiutil.ADMIN) {
        return apiutil.respond(res, 403, 'Forbidden: privileged operation (admin)')
    }
    const period = parsePeriod(req.query)
    if (typeof period === 'string') {
        return apiutil.respond(res, 400, `Bad Request: ${period}`)
    }
    try {
        const {total, entries} = await queryAudit({
            email: text(req.query.email),
            serial: text(req.query.serial),
            action: text(req.query.action),
            from: period.from === undefined ? undefined : new Date(period.from),
            to: period.to === undefined ? undefined : new Date(period.to),
            limit: integer(req.query.limit),
            offset: integer(req.query.offset),
        })
        return apiutil.respond(res, 200, 'Audit log', {total, entries})
    }
    catch (err: unknown) {
        apiutil.internalError(res, 'Failed to read the audit log: %s', caughtErrorStack(err))
    }
}

export default {
    getAuditLog,
}
