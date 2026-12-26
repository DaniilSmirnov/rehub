import operations from '../generated/operations.json' with {type: 'json'}

/** One operation of the OpenAPI spec, as scripts/generate-operations.ts writes it. */
export interface SpecOperation {
    operationId: string
    method: string
    /** Path template under /api/v1, e.g. /users/{email} */
    path: string
    tags: string[]
    /** Documented response codes, "default" included */
    responses: string[]
    /** A minimal request that passes the spec's validation */
    sample: {
        path: Record<string, string>
        query: Record<string, unknown>
        body?: unknown
    }
}

export const specOperations = operations as SpecOperation[]

export const operationKey = (method: string, path: string) => `${method.toUpperCase()} ${path}`

const byKey = new Map(specOperations.map(operation => [operationKey(operation.method, operation.path), operation]))

export const findOperation = (method: string, path: string): SpecOperation | undefined =>
    byKey.get(operationKey(method, path))
