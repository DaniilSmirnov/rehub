// Typed client for the rehub REST API. The types in schema.ts are generated from
// lib/units/api/swagger/api_v1.yaml by openapi-typescript; the calls go through openapi-fetch.
import createClient, {type Client, type ClientOptions} from 'openapi-fetch'
import type {components, operations, paths} from './schema.js'

export type {components, operations, paths}

/** A schema of the spec by name, e.g. `Schema<'Device'>`. */
export type Schema<Name extends keyof components['schemas']> = components['schemas'][Name]

export type RehubClient = Client<paths>

export interface RehubClientOptions extends Omit<ClientOptions, 'baseUrl'> {
    /** Root address of the instance, e.g. `https://rehub.example.com`; `/api/v1` is added. */
    url: string
    /** Access token from Settings → Keys, sent as `Authorization: Bearer <token>`. */
    token?: string
}

export function apiBaseUrl(url: string): string {
    const root = url.replace(/\/+$/, '')
    return root.endsWith('/api/v1') ? root : `${root}/api/v1`
}

export function createRehubClient({url, token, ...options}: RehubClientOptions): RehubClient {
    const client = createClient<paths>({...options, baseUrl: apiBaseUrl(url)})
    if (token) {
        client.use({
            onRequest({request}) {
                request.headers.set('Authorization', `Bearer ${token}`)
                return request
            },
        })
    }
    return client
}
