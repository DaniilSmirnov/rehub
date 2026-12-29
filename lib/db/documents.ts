import type { Document } from 'mongodb';

export interface AdbKey {title: string; fingerprint: string; publicKey?: string}
export interface UserDocument {
    ip?: string
    group?: string
    createdAt?: Date
    lastLoggedInAt?: Date
    forwards?: unknown[]
    settings?: Document
    acceptedPolicy?: boolean
    email: string
    name: string
    privilege: string
    adbKeys: AdbKey[]
    groups: {subscribed: string[]; lock: boolean; quotas: Document}
}
export interface TeamDocument {
    id: string
    name: string
    groups: string[]
    users: string[]
}
export interface GroupDocument {
    createdAt?: Date
    ticket?: string | null
    envUserGroupsNumber?: number
    envUserGroupsDuration?: number
    envUserGroupsRepetitions?: number
    privilege: string
    duration: number
    repetitions: number
    runUrl: string | undefined
    lock: {user: boolean; admin: boolean}
    isActive: boolean
    state: string
    class: string
    id: string
    name: string
    owner: {email: string; name: string}
    devices: string[]
    users: string[]
    moderators: string[]
    dates: {start: Date; stop: Date}[]
}
export interface DeviceDocument extends Document {present?: boolean;restoreOwner?: import("../util/owner-claim.js").OwnerClaim | null; serial: string; reverseForwards: Document[]}
export interface Collections {
    vncauth: Document
    logs: Document
    accessTokens: Document
    statistics: Document
    audit: Document
    users: UserDocument
    groups: GroupDocument
    teams: TeamDocument
    devices: DeviceDocument
    outbox: OutboxDocument
    groupTasks: GroupTaskDocument
    leases: LeaseDocument
}

/** A side effect of a committed write, queued in the same transaction (db/outbox.ts). */
export interface OutboxDocument {
    _id?: import('mongodb').ObjectId
    kind: 'broadcast' | 'ungroup'
    // broadcast: the wire envelope to publish to the apps
    payload?: Uint8Array | import('mongodb').Binary
    // ungroup: the device whose control is released
    serial?: string
    createdAt: Date
    attempts: number
    nextAttemptAt: Date
}

export type GroupTaskType = 'ACTIVATE' | 'TRIM_WINDOWS' | 'EXPIRE_WINDOW' | 'EXPIRE_GROUP'

/** A scheduled group transition (db/group-tasks.ts), claimed by one replica at a time. */
export interface GroupTaskDocument {
    _id: string
    groupId: string
    type: GroupTaskType
    dueAt: Date
    // The time the plan was made: the plan is replayed for it when the task runs
    plannedAt: Date
    // Changes on every replan, so a run of an outdated plan does nothing
    token: string
    leaseUntil: Date
    owner: string | null
    attempts: number
}

/** A named leadership lease (db/lease.ts). */
export interface LeaseDocument {
    _id: string
    owner: string
    until: Date
}

export type CreateGroupInput = Omit<GroupDocument, 'id' | 'devices' | 'lock' | 'users' | 'moderators' | 'runUrl'> & {
    users?: string[]
    moderators?: string[]
    runUrl?: string
}
