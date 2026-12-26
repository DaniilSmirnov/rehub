import {expectFailure, expectRejected, expectSuccess, expectValidationError} from '../helpers/checks.ts'
import {ADMIN_EMAIL} from '../helpers/env.ts'
import {expect, randomString, test} from '../helpers/fixtures.ts'

test.describe('GET /metrics', () => {
    test('exposes Prometheus metrics', async({admin}) => {
        const {data, response} = await admin.GET('/metrics', {parseAs: 'text'})
        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toContain('text/plain')
        expect(data).toMatch(/^# HELP /m)
        expect(data).toContain('rehub_')
    })

    test('is for admins only', async({users}) => {
        const user = await users.service()
        expectRejected(await user.api.GET('/metrics', {parseAs: 'json'}), 403, 'Forbidden: privileged operation (admin)')
    })
})

test.describe('Statistics', () => {
    test('POST /stats saves a custom event', async({users, firstDeviceSerial}) => {
        const user = await users.service()
        expectSuccess(await user.api.POST('/stats', {
            body: {serial: firstDeviceSerial, action: `api-test-${randomString()}`},
        }), 200, 'Saved')
    })

    test('GET /stats/usage reports the usage of a period', async({admin}) => {
        const to = new Date()
        const from = new Date(to.getTime() - 7 * 24 * 3600_000)
        const body = expectSuccess(await admin.GET('/stats/usage', {
            params: {query: {from: from.toISOString(), to: to.toISOString(), tzOffset: -180}},
        }))
        expect(body).toMatchObject({from: from.getTime(), to: to.getTime()})
        for (const key of ['devices', 'users', 'summary', 'daily', 'hourly', 'models'] as const) {
            expect(body[key], key).toBeDefined()
        }
    })

    test('GET /stats/usage refuses a period that ends before it starts', async({admin}) => {
        expectFailure(await admin.GET('/stats/usage', {
            params: {query: {from: new Date().toISOString(), to: new Date(Date.now() - 3600_000).toISOString()}},
        }), 400, 'Bad Request: from must not be after to')
    })

    test('GET /stats/usage refuses a time zone offset out of range', async({admin}) => {
        expectValidationError(await admin.GET('/stats/usage', {params: {query: {tzOffset: 900}}}), 'tzOffset', 'must be <= 840')
    })

    test('GET /stats/usage is for admins only', async({users}) => {
        const user = await users.service()
        expectRejected(await user.api.GET('/stats/usage'), 403, 'Forbidden: privileged operation (admin)')
    })
})

test.describe('GET /audit', () => {
    test('records the changes made through the API', async({admin, users}) => {
        const user = await users.regular()
        await expect.poll(async() => {
            const body = expectSuccess(await admin.GET('/audit', {
                params: {query: {email: ADMIN_EMAIL, action: 'api.createUser', limit: 50}},
            }), 200, 'Audit log')
            return body.entries.find(entry => (entry as {target?: string}).target === user.email)
        }).toMatchObject({
            action: 'api.createUser',
            source: 'api',
            actor: {email: ADMIN_EMAIL},
            success: true,
            details: {method: 'POST', status: 201},
        })
    })

    test('pages through the log', async({admin}) => {
        const first = expectSuccess(await admin.GET('/audit', {params: {query: {limit: 1, offset: 0}}}))
        expect(first.entries).toHaveLength(1)
        expect(first.total).toBeGreaterThanOrEqual(1)
        const period = expectSuccess(await admin.GET('/audit', {
            params: {query: {from: new Date(Date.now() - 3600_000).toISOString(), to: new Date().toISOString()}},
        }))
        expect(period.total).toBeGreaterThanOrEqual(1)
    })

    test('refuses a period that ends before it starts', async({admin}) => {
        expectFailure(await admin.GET('/audit', {
            params: {query: {from: new Date().toISOString(), to: new Date(Date.now() - 3600_000).toISOString()}},
        }), 400, 'Bad Request: from must not be after to')
    })

    test('is for admins only', async({users}) => {
        const user = await users.service()
        expectRejected(await user.api.GET('/audit'), 403, 'Forbidden: privileged operation (admin)')
    })
})
