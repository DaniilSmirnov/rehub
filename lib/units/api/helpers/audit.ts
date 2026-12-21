/**
 * Every REST call that changes something (not GET/HEAD/OPTIONS) goes to the audit
 * log once its response is sent, with the operation id, the caller and the status.
 */
import type {Request, Response} from 'express'
import {recordAudit} from '../../../db/audit.js'

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export function auditApiRequest(req: Request, res: Response): void {
    if (READ_METHODS.has(req.method)) {
        return
    }
    const operationId: string | undefined = (req as any).operationDoc?.operationId
    const params: Record<string, string> = {...req.params}
    const user = (req as any).user
    const path = req.path
    res.once('finish', () => {
        void recordAudit({
            action: `api.${operationId ?? `${req.method.toLowerCase()} ${path}`}`,
            source: 'api',
            actor: user?.email ? {email: user.email, name: user.name, privilege: user.privilege} : null,
            deviceSerial: params.serial,
            target: params.email ?? params.id ?? params.title ?? params.name,
            success: res.statusCode < 400,
            details: {method: req.method, path, status: res.statusCode},
        })
    })
}
