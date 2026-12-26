// Writes generated/operations.json: every operation of the ReHub OpenAPI spec, the response codes
// it documents and a minimal request that passes the spec's validation. The coverage reporter
// compares what the suites called against this list, and the auth matrix calls each operation
// with these requests. Run with `npm run generate` after the spec changes.
import {readFileSync, writeFileSync} from 'node:fs'
import {dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import yaml from 'js-yaml'
import type {SpecOperation} from '../helpers/operations.ts'

interface Schema {
    $ref?: string
    type?: string
    enum?: unknown[]
    minimum?: number
    maximum?: number
    required?: string[]
    properties?: Record<string, Schema>
    items?: Schema
}
interface Parameter {$ref?: string; name: string; in: string; required?: boolean; schema?: Schema}
interface RequestBody {$ref?: string; required?: boolean; content?: Record<string, {schema?: Schema}>}
interface Operation {
    operationId: string
    tags?: string[]
    parameters?: Parameter[]
    requestBody?: RequestBody
    responses: Record<string, unknown>
}
interface Spec {
    paths: Record<string, Record<string, Operation | Parameter[]>>
    components: Record<string, Record<string, unknown>>
}

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const specPath = resolve(root, '../../lib/units/api/swagger/api_v1.yaml')
const spec = yaml.load(readFileSync(specPath, 'utf8')) as Spec
const METHODS = ['get', 'post', 'put', 'delete', 'patch']

function deref<T extends {$ref?: string}>(value: T): T {
    if (!value.$ref) {
        return value
    }
    const [, , kind, name] = value.$ref.split('/')
    return deref(spec.components[kind][name] as T)
}

function sample(schema: Schema | undefined): unknown {
    const resolved = schema ? deref(schema) : {}
    if (resolved.enum?.length) {
        return resolved.enum[0]
    }
    switch (resolved.type) {
    case 'integer':
    case 'number':
        return resolved.minimum ?? Math.min(1, resolved.maximum ?? 1)
    case 'boolean':
        return true
    case 'array':
        return []
    case 'object':
        return Object.fromEntries((resolved.required ?? []).map(name =>
            [name, sample(resolved.properties?.[name])]))
    default:
        return 'api-tests'
    }
}

const operations: SpecOperation[] = []
for (const [path, item] of Object.entries(spec.paths)) {
    const common = (Array.isArray(item.parameters) ? item.parameters : []).map(deref)
    for (const method of METHODS) {
        const operation = item[method] as Operation | undefined
        if (!operation) {
            continue
        }
        const parameters = [...common, ...(operation.parameters ?? []).map(deref)]
        const body = operation.requestBody && deref(operation.requestBody)
        const bodySchema = body?.content?.['application/json']?.schema
        operations.push({
            operationId: operation.operationId,
            method: method.toUpperCase(),
            path,
            tags: operation.tags ?? [],
            responses: Object.keys(operation.responses),
            sample: {
                path: Object.fromEntries(parameters.filter(p => p.in === 'path')
                    .map(p => [p.name, `api-tests-${p.name}`])),
                query: Object.fromEntries(parameters.filter(p => p.in === 'query' && p.required)
                    .map(p => [p.name, sample(p.schema)])),
                ...(body?.required && {body: bodySchema ? sample({type: 'object', ...deref(bodySchema)}) : {}}),
            },
        })
    }
}

writeFileSync(resolve(root, 'generated/operations.json'), JSON.stringify(operations, null, 2) + '\n')
console.log(`${operations.length} operations → generated/operations.json`)
