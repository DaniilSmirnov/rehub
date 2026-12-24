import {describe, expect, it, vi} from 'vitest'

const {insertOne} = vi.hoisted(() => ({insertOne: vi.fn()}))
vi.mock('../../../lib/db/index.js', () => ({
    default: {
        connect: vi.fn(async() => undefined),
        collection: () => ({insertOne, createIndex: vi.fn(async() => undefined)}),
    }
}))

import {buildAuditFilter, recordAudit, sanitizeDetails, toAuditEntry} from '../../../lib/db/audit.js'

describe('audit', () => {
    it('drops secrets and cuts long strings', () => {
        expect(sanitizeDetails({
            command: 'x'.repeat(600),
            password: 'p',
            jwt: 'j',
            accessToken: 't',
            enabled: true,
            nested: {a: 1},
            list: ['a', 'b'],
        })).toEqual({command: `${'x'.repeat(500)}…`, enabled: true, list: ['a', 'b']})
        expect(sanitizeDetails({token: 'x'})).toBeUndefined()
    })

    it('keeps only known fields', () => {
        const now = new Date(0)
        expect(toAuditEntry({
            action: 'shell.command',
            source: 'websocket',
            actor: {email: 'a@b', name: 'A'},
            deviceSerial: 's1',
            details: {command: 'ls', jwt: 'secret'},
        }, now)).toEqual({
            action: 'shell.command',
            source: 'websocket',
            timestamp: now,
            actor: {email: 'a@b', name: 'A'},
            deviceSerial: 's1',
            details: {command: 'ls'},
        })
        expect(toAuditEntry({action: 'x', source: 'api', actor: null}, now)).toEqual({action: 'x', source: 'api', timestamp: now})
    })

    it('builds a filter with an escaped action prefix and a period', () => {
        const from = new Date(1)
        expect(buildAuditFilter({email: 'a@b', serial: 's', action: 'api.', from})).toEqual({
            'actor.email': 'a@b',
            deviceSerial: 's',
            action: {$regex: '^api\\.'},
            timestamp: {$gte: from},
        })
        expect(buildAuditFilter({})).toEqual({})
    })

    it('does not throw when the write fails', async() => {
        insertOne.mockRejectedValueOnce(new Error('down'))
        await expect(recordAudit({action: 'x', source: 'api'})).resolves.toBeUndefined()
        insertOne.mockResolvedValueOnce({})
        await recordAudit({action: 'device.take', source: 'processor', deviceSerial: 's'})
        expect(insertOne).toHaveBeenLastCalledWith(expect.objectContaining({action: 'device.take', deviceSerial: 's'}))
    })
})
