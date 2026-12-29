// Every operation of the spec, called the way its spec allows, with credentials that must not get
// through: none at all, and a regular user's on the operations tagged admin.
import {expectRejected} from '../helpers/checks.ts'
import type {Api} from '../helpers/client.ts'
import {test} from '../helpers/fixtures.ts'
import {specOperations, type SpecOperation} from '../helpers/operations.ts'

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH'
type LooseRequest = (method: Method, path: string, init: {
    params: {path: Record<string, string>; query: Record<string, unknown>}
    body?: unknown
}) => Promise<{response: Response; error?: unknown}>

// The spec's paths are typed one by one; here they come from a list
const call = (api: Api, operation: SpecOperation) => (api.request as unknown as LooseRequest)(
    operation.method as Method, operation.path, {
        params: {path: operation.sample.path, query: operation.sample.query},
        ...(operation.sample.body !== undefined && {body: operation.sample.body}),
    })

test.describe('Without credentials', () => {
    for (const operation of specOperations) {
        test(`${operation.method} ${operation.path} answers 401`, async({anonymous}) => {
            expectRejected(await call(anonymous, operation), 401, 'Requires Authentication')
        })
    }
})

test.describe('Admin operations with a user token', () => {
    for (const operation of specOperations.filter(operation => operation.tags.includes('admin'))) {
        test(`${operation.method} ${operation.path} answers 403`, async({users}) => {
            const user = await users.service()
            expectRejected(await call(user.api, operation), 403, 'Forbidden: privileged operation (admin)')
        })
    }
})
