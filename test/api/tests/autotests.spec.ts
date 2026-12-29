import {expectFailure, expectSuccess, expectValidationError} from '../helpers/checks.ts'
import type {Api} from '../helpers/client.ts'
import type {operations} from '../generated/schema.d.ts'
import {expect, randomString, test} from '../helpers/fixtures.ts'

const ABI = 'armeabi-v7a'

type CaptureQuery = operations['captureDevices']['parameters']['query']

/** GET /autotests; the group it makes is freed after the test */
async function capture(admin: Api, track: (id: string) => void, query: Record<string, unknown>) {
    // Cast: the validation cases send values the spec refuses
    const wanted = {timeout: 600, amount: 2, need_amount: true, abi: ABI, run: `Test-run-${randomString()}`, ...query}
    const result = await admin.GET('/autotests', {params: {query: wanted as CaptureQuery}})
    const id = (result.data?.group as {id?: string} | undefined)?.id
    if (id) {
        track(id)
    }
    return result
}

test.describe('Autotests @smoke', () => {
    test('captures devices for a run and frees them', async({admin, groups}) => {
        const run = `Test-run-${randomString()}`
        const result = await capture(admin, groups.track, {run})
        const body = expectSuccess(result, 200, 'Added (group devices)')
        const group = body.group as {id: string; devices: Record<string, unknown>[]}
        expect(group.devices).toHaveLength(2)
        for (const device of group.devices) {
            expect(device).toMatchObject({
                present: true, owner: null, status: 3, ready: true, remoteConnect: false, abi: ABI,
                group: {id: group.id, name: run},
            })
        }

        const queue = expectSuccess(await admin.GET('/autotests/queue'), 200, 'Autotest queue')
        expect(queue.queue).toEqual([])

        expectSuccess(await admin.DELETE('/autotests', {params: {query: {group: group.id}}}), 200, 'Deleted (groups)')
        expectFailure(await admin.GET('/groups/{id}', {params: {path: {id: group.id}}}), 404)
    })

    test('adds devices to the group of a run', async({admin, groups}) => {
        const body = expectSuccess(await capture(admin, groups.track, {amount: 1}), 200, 'Added (group devices)')
        const group = body.group as {id: string}
        const added = expectSuccess(await admin.GET('/autotests/{id}/addDevices/', {
            params: {path: {id: group.id}, query: {amount: 1, need_amount: true, abi: ABI}},
        }), 200, 'Added (group devices)')
        expect((added.group as {devices: unknown[]}).devices).toHaveLength(2)
    })

    test('answers 409 when the run needs more devices than are free', async({admin, groups}) => {
        expectFailure(await capture(admin, groups.track, {amount: 100}), 409, 'Cant create group. Not enough free devices')
    })

    test('waits for devices and gives up after the wait', async({admin, groups}) => {
        const started = Date.now()
        expectFailure(await capture(admin, groups.track, {amount: 100, wait: 2}),
            409, 'Cant create group. Not enough free devices (waited 2 s)')
        expect(Date.now() - started).toBeGreaterThanOrEqual(1900)
    })

    test('refuses a wait longer than an hour', async({admin, groups}) => {
        const result = await capture(admin, groups.track, {wait: 3601})
        expect(result.response.status).toBe(400)
    })

    test('a user may not take more than two devices', async({users, groups}) => {
        const user = await users.service()
        expectFailure(await capture(user.api, groups.track, {amount: 3}), 400, 'Non admins cant use more than 2 devices')
    })

    test('freeing an unknown group answers 404', async({admin}) => {
        expectFailure(await admin.DELETE('/autotests', {params: {query: {group: `group-${randomString()}`}}}),
            404, 'Not Found (groups)')
    })
})

test.describe('Autotests validation @regression', () => {
    const invalid = [
        {name: 'minimum timeout', query: {timeout: 59}, path: 'timeout', message: 'must be >= 60'},
        {name: 'maximum timeout', query: {timeout: 10801}, path: 'timeout', message: 'must be <= 10800'},
        {name: 'absent timeout', query: {timeout: undefined}, path: 'timeout', message: "must have required property 'timeout'"},
        {name: 'minimum amount', query: {amount: 0}, path: 'amount', message: 'must be >= 1'},
    ]
    for (const {name, query, path, message} of invalid) {
        test(`${name} validation`, async({admin, groups}) => {
            expectValidationError(await capture(admin, groups.track, query), path, message)
        })
    }

    for (const {name, query} of [
        {name: 'positive timeout', query: {timeout: 300}},
        {name: 'positive amount', query: {amount: 1}},
    ]) {
        test(`${name} validation`, async({admin, groups}) => {
            const body = expectSuccess(await capture(admin, groups.track, query), 200, 'Added (group devices)')
            expectSuccess(await admin.DELETE('/autotests', {params: {query: {group: (body.group as {id: string}).id}}}),
                200, 'Deleted (groups)')
        })
    }
})

test.describe('Autotests load', () => {
    test('two workers capture and free devices in turn', async({admin, groups}) => {
        async function worker(number: number) {
            for (let run = 0; run < 7; run++) {
                const result = await capture(admin, groups.track, {
                    amount: 2, need_amount: false, run: `test_worker_${number}.${run}`, timeout: 1200, wait: 30,
                })
                const body = expectSuccess(result, 200)
                await new Promise(resolve => setTimeout(resolve, 200 + Math.random() * 300))
                expectSuccess(await admin.DELETE('/autotests', {params: {query: {group: (body.group as {id: string}).id}}}))
            }
        }
        await Promise.all([worker(0), worker(1)])
    })
})

test.describe('Autotests device commands', () => {
    test('installing on an unknown device answers 404', async({admin}) => {
        expectFailure(await admin.POST('/autotests/install/{serial}', {
            params: {path: {serial: 'no-such-device'}},
            body: {url: 'http://localhost/app.apk'},
        }), 404, 'Could not find device by serial')
    })

    test('using an unknown device answers 404', async({admin}) => {
        expectFailure(await admin.POST('/autotests/useDevice', {body: {serial: 'no-such-device'}}), 404, 'Device not found')
    })
})
