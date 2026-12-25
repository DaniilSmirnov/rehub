import type {IncomingHttpHeaders} from 'http'

// Headers that describe the incoming connection, not the request, and must
// not be copied onto a new request to another host.
const HOP_BY_HOP = new Set([
    'connection', 'content-length', 'expect', 'host', 'keep-alive', 'proxy-connection',
    'te', 'trailer', 'transfer-encoding', 'upgrade'
])

// Request headers to pass on (cookies, Authorization, Internal) when a unit
// fetches a resource on behalf of a client.
export const forwardHeaders = (headers?: IncomingHttpHeaders | Record<string, string | string[] | undefined>): Record<string, string> =>
    Object.fromEntries(
        Object.entries(headers ?? {})
            .filter(([name, value]) => value !== undefined && !HOP_BY_HOP.has(name.toLowerCase()))
            .map(([name, value]) => [name, Array.isArray(value) ? value.join(', ') : String(value)])
    )
