import createClient, {type Client, type Middleware} from 'openapi-fetch'
import type {paths} from '../generated/schema.d.ts'
import {recordHit} from './coverage.ts'
import {baseUrl} from './env.ts'

export type Api = Client<paths>

// Counts the operation (by its path template, e.g. /users/{email}) and the status it answered
const coverage: Middleware = {
    onResponse({request, response, schemaPath}) {
        recordHit({method: request.method, path: schemaPath, status: response.status})
    },
}

/**
 * A typed client of /api/v1. With a token it sends `Authorization: Bearer <token>`;
 * `headers` replaces that, to send malformed credentials.
 */
export function apiClient(token?: string, headers?: Record<string, string>): Api {
    const client = createClient<paths>({
        baseUrl: `${baseUrl}/api/v1`,
        headers: headers ?? (token === undefined ? {} : {Authorization: `Bearer ${token}`}),
    })
    client.use(coverage)
    return client
}
