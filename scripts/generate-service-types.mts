import {readFileSync, writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const source = readFileSync(new URL('../vendor/STFService/wire.proto', import.meta.url), 'utf8')
const enums = [...source.matchAll(/enum\s+(\w+)\s*\{([^}]+)\}/g)].map(([, name, body]) => ({
    name, values: [...body.matchAll(/(\w+)\s*=\s*(-?\d+)\s*;/g)].map(([, key, value]) => ({key, value}))
}))
const messages = [...source.matchAll(/message\s+(\w+)\s*\{([^}]*)\}/g)].map(([, name, body]) => ({
    name, fields: [...body.matchAll(/(required|optional|repeated)\s+(\w+)\s+(\w+)\s*=\s*\d+\s*;/g)]
        .map(([, rule, type, field]) => ({rule, type, field}))
}))
const scalarTypes: Record<string, string> = {
    string: 'string', bool: 'boolean', bytes: 'LegacyBinary',
    uint32: 'number', int32: 'number', double: 'number', float: 'number'
}
const typeOf = (field: typeof messages[number]['fields'][number]) =>
    `${scalarTypes[field.type] ?? field.type}${field.rule === 'repeated' ? '[]' : ''}`
const output = [
    '// Generated from vendor/STFService/wire.proto by scripts/generate-service-types.mts.',
    '// protobuf.js v5 supplies the runtime constructors; this file describes their wire contract.',
    'export interface LegacyByteBuffer {toBuffer(): Buffer}',
    'export type LegacyBinary = Uint8Array | LegacyByteBuffer',
    'export interface LegacyMessage {encodeNB(): Buffer}',
    ...enums.map(value => `export type ${value.name} = ${value.values.map(item => item.value).join(' | ')}`),
    ...messages.map(message => `export interface ${message.name} {\n${message.fields.map(field =>
        `    ${field.field}${field.rule === 'optional' ? '?' : ''}: ${typeOf(field)}${field.rule === 'optional' ? ' | null' : ''}`).join('\n')}\n}`),
    'export interface ServiceProtocol {',
    ...enums.map(value => `    ${value.name}: {${value.values.map(item => `readonly ${item.key}: ${item.value}`).join('; ')}}`),
    ...messages.map(message => `    ${message.name}: {\n` +
        `        new(fields?: Partial<${message.name}>): ${message.name} & LegacyMessage\n` +
        `        new(${message.fields.map(field => `${field.field}?: ${typeOf(field)} | null`).join(', ')}): ${message.name} & LegacyMessage\n` +
        `        decode(value: LegacyBinary): ${message.name} & LegacyMessage\n    }`),
    '}', ''
].join('\n')
const destination = fileURLToPath(new URL('../lib/types/stf-service.ts', import.meta.url))
if (process.argv.includes('--check')) {
    if (readFileSync(destination, 'utf8') !== output) {
        throw new Error('STF service declarations are stale; run npm run generate:service-types')
    }
} else {
    writeFileSync(destination, output)
}
