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
}

export type CreateGroupInput = Omit<GroupDocument, 'id' | 'devices' | 'lock' | 'users' | 'moderators' | 'runUrl'> & {
    users?: string[]
    moderators?: string[]
    runUrl?: string
}
