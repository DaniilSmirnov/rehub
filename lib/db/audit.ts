import {errorMessage as formatCaughtError} from '../util/validation.js'
/**
 * Audit log: who did what to which device or entity, and when.
 *
 * Entries go to the `audit` collection. Writes never throw: a failed audit write
 * is logged and the audited operation goes on. Entries expire after
 * AUDIT_RETENTION_DAYS through a TTL index on `timestamp`.
 */
import type {Collection, Filter} from 'mongodb'
import db from './index.js'
import logger from '../util/logger.js'

const log = logger.createLogger('db:audit')

export const AUDIT_COLLECTION = 'audit'
export const AUDIT_RETENTION_DAYS = 365
export const AUDIT_MAX_LIMIT = 1000
const MAX_STRING = 500

export type AuditSource = 'api' | 'websocket' | 'processor'

export interface AuditActor {
    email: string
    name?: string
    privilege?: string
}

export interface AuditInput {
    action: string
    source: AuditSource
    actor?: AuditActor | null
    deviceSerial?: string
    groupId?: string
    target?: string
    success?: boolean
    details?: Record<string, unknown>
}

export interface AuditEntry extends AuditInput {
    timestamp: Date
}

export interface AuditQuery {
    email?: string
    serial?: string
    action?: string
    from?: Date
    to?: Date
    limit?: number
    offset?: number
}

let indexesReady: Promise<void> | null = null

const collection = (): Collection<AuditEntry> => db.collection(AUDIT_COLLECTION) as unknown as Collection<AuditEntry>

export function ensureAuditIndexes(): Promise<void> {
    if (!indexesReady) {
        indexesReady = (async() => {
            const audit = collection()
            await Promise.all([
                audit.createIndex({timestamp: 1}, {expireAfterSeconds: AUDIT_RETENTION_DAYS * 24 * 3600}),
                audit.createIndex({'actor.email': 1, timestamp: -1}),
                audit.createIndex({deviceSerial: 1, timestamp: -1}),
                audit.createIndex({action: 1, timestamp: -1}),
            ])
        })().catch((err: unknown) => {
            indexesReady = null
            log.warn('Unable to create audit indexes: %s', formatCaughtError(err))
        })
    }
    return indexesReady
}

/** Cut long strings and drop values that do not belong in a log (secrets, binary). */
export function sanitizeDetails(details: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
    if (!details) {
        return undefined
    }
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(details)) {
        if (/pass(word)?|secret|token|jwt|authorization|cookie/i.test(key)) {
            continue
        }
        if (typeof value === 'string') {
            out[key] = value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value
        }
        else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
            out[key] = value
        }
        else if (Array.isArray(value) && value.every((item) => typeof item === 'string' || typeof item === 'number')) {
            out[key] = value.slice(0, 50)
        }
    }
    return Object.keys(out).length ? out : undefined
}

export function toAuditEntry(input: AuditInput, now = new Date()): AuditEntry {
    const entry: AuditEntry = {action: input.action, source: input.source, timestamp: now}
    if (input.actor?.email) {
        entry.actor = {email: input.actor.email}
        if (input.actor.name) {
            entry.actor.name = input.actor.name
        }
        if (input.actor.privilege) {
            entry.actor.privilege = input.actor.privilege
        }
    }
    if (input.deviceSerial) {
        entry.deviceSerial = input.deviceSerial
    }
    if (input.groupId) {
        entry.groupId = input.groupId
    }
    if (input.target) {
        entry.target = input.target
    }
    if (typeof input.success === 'boolean') {
        entry.success = input.success
    }
    const details = sanitizeDetails(input.details)
    if (details) {
        entry.details = details
    }
    return entry
}

export async function recordAudit(input: AuditInput): Promise<void> {
    try {
        await db.connect()
        void ensureAuditIndexes()
        await collection().insertOne(toAuditEntry(input))
    }
    catch (err: unknown) {
        log.warn('Unable to write audit entry "%s": %s', input.action, formatCaughtError(err))
    }
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function buildAuditFilter(query: AuditQuery): Filter<AuditEntry> {
    const filter: Filter<AuditEntry> = {}
    if (query.email) {
        filter['actor.email'] = query.email
    }
    if (query.serial) {
        filter.deviceSerial = query.serial
    }
    if (query.action) {
        // A prefix: "device." matches every device action
        filter.action = {$regex: `^${escapeRegExp(query.action)}`}
    }
    if (query.from || query.to) {
        filter.timestamp = {
            ...(query.from && {$gte: query.from}),
            ...(query.to && {$lte: query.to}),
        }
    }
    return filter
}

export async function queryAudit(query: AuditQuery): Promise<{total: number, entries: (AuditEntry & {id: string})[]}> {
    await db.connect()
    const filter = buildAuditFilter(query)
    const limit = Math.min(Math.max(query.limit ?? 100, 1), AUDIT_MAX_LIMIT)
    const offset = Math.max(query.offset ?? 0, 0)
    const [total, documents] = await Promise.all([
        collection().countDocuments(filter),
        collection().find(filter)
            .sort({timestamp: -1})
            .skip(offset)
            .limit(limit)
            .toArray(),
    ])
    const entries = documents.map(({_id, ...entry}) => ({id: String(_id), ...entry}))
    return {total, entries}
}
