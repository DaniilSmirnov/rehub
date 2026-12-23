import { Response } from 'express'
import dbapi from '../../../db/api.js'
import * as apiutil from '../../../util/apiutil.js'
import type { ApiRequest } from '../types.js'
function writeStats(req: ApiRequest, res: Response) {
    const user = req.user.name
    const serial = req.query.serial
    const action = req.query.action
    dbapi.sendEvent(action ?? 'unknown', {user}, {deviceSerial: serial, userEmail: req.user.email}, Date.now())
        .then((r) => {

            apiutil.respond(res, 200, 'Event recorded', {id: r.insertedId})
        })
        .catch(() => {
            apiutil.internalError(res, 'Failed')
        })
}
export { writeStats }
export default {
    writeStats: writeStats
}
