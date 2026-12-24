import {EventEmitter} from 'node:events'
import {describe, expect, it, vi} from 'vitest'

const {recordAudit} = vi.hoisted(() => ({recordAudit: vi.fn(async() => undefined)}))
vi.mock('../../../../lib/db/audit.js', () => ({recordAudit}))

import {auditApiRequest} from '../../../../lib/units/api/helpers/audit.js'
import {parsePeriod} from '../../../../lib/units/api/helpers/period.js'

const DAY = 24 * 3600 * 1000

describe('parsePeriod', () => {
    it('defaults to the last N days', () => {
        expect(parsePeriod({}, 100 * DAY, 30)).toEqual({from: 70 * DAY, to: 100 * DAY})
    })

    it('reads ISO dates and rejects bad ones', () => {
        expect(parsePeriod({from: '1970-01-02T00:00:00Z'}, 10 * DAY)).toEqual({from: DAY, to: undefined})
        expect(parsePeriod({from: 'nope'})).toBe('from and to must be ISO 8601 dates')
        expect(parsePeriod({from: '1970-01-03T00:00:00Z', to: '1970-01-02T00:00:00Z'})).toBe('from must not be after to')
    })
})

describe('auditApiRequest', () => {
    const request = (method: string) => ({
        method,
        path: '/users/a@b',
        params: {email: 'a@b'},
        operationDoc: {operationId: 'deleteUser'},
        user: {email: 'admin@x', name: 'Admin', privilege: 'admin'},
    }) as any

    it('logs a changing call once the response is sent', () => {
        const res = Object.assign(new EventEmitter(), {statusCode: 200}) as any
        auditApiRequest(request('DELETE'), res)
        expect(recordAudit).not.toHaveBeenCalled()
        res.emit('finish')
        expect(recordAudit).toHaveBeenCalledWith({
            action: 'api.deleteUser',
            source: 'api',
            actor: {email: 'admin@x', name: 'Admin', privilege: 'admin'},
            deviceSerial: undefined,
            target: 'a@b',
            success: true,
            details: {method: 'DELETE', path: '/users/a@b', status: 200},
        })
    })

    it('skips reads', () => {
        recordAudit.mockClear()
        const res = Object.assign(new EventEmitter(), {statusCode: 200}) as any
        auditApiRequest(request('GET'), res)
        res.emit('finish')
        expect(recordAudit).not.toHaveBeenCalled()
    })
})
