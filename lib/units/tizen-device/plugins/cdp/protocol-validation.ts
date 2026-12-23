import type CDP from 'chrome-remote-interface'
import {isRecord, isStringArray} from '../../../../util/validation.js'

const isType = (value: unknown): value is CDP.TypeEnum =>
    value === 'any' || value === 'array' || value === 'boolean' || value === 'integer'
    || value === 'number' || value === 'object' || value === 'string'
const optional = (value: unknown, test: (value: unknown) => boolean) => value === undefined || test(value)
const arrayOf = (value: unknown, test: (value: unknown) => boolean) => Array.isArray(value) && value.every(test)
const isString = (value: unknown) => typeof value === 'string'
const isBoolean = (value: unknown) => typeof value === 'boolean'
const metadata = (value: Record<string, unknown>) => optional(value.description, isString)
    && optional(value.experimental, isBoolean) && optional(value.deprecated, isBoolean)
const items = (value: unknown) => isRecord(value) && optional(value.type, isType) && optional(value.$ref, isString)
const parameter = (value: unknown) => isRecord(value) && typeof value.name === 'string' && metadata(value)
    && optional(value.optional, isBoolean) && optional(value.$ref, isString) && optional(value.type, isType)
    && optional(value.items, items) && optional(value.enum, isStringArray)
const typeElement = (value: unknown) => isRecord(value) && typeof value.id === 'string' && metadata(value)
    && isType(value.type) && optional(value.enum, isStringArray) && optional(value.items, items)
    && optional(value.properties, value => arrayOf(value, parameter))
const event = (value: unknown) => isRecord(value) && typeof value.name === 'string' && metadata(value)
    && optional(value.parameters, value => arrayOf(value, parameter))
const command = (value: unknown) => isRecord(value) && event(value) && optional(value.redirect, isString)
    && optional(value.returns, value => arrayOf(value, parameter))
const domain = (value: unknown) => isRecord(value) && typeof value.domain === 'string' && metadata(value)
    && optional(value.dependencies, isStringArray) && arrayOf(value.commands, command)
    && optional(value.events, value => arrayOf(value, event)) && optional(value.types, value => arrayOf(value, typeElement))

export function isCdpProtocol(value: unknown): value is CDP.Protocol {
    return isRecord(value) && isRecord(value.version) && typeof value.version.major === 'string'
        && typeof value.version.minor === 'string' && arrayOf(value.domains, domain)
}
