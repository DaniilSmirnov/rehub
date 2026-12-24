import type { Document,UpdateResult } from 'mongodb'

export interface MutationResult<T> {
    modifiedCount: number
    matchedCount: number
    locked?: boolean
    skipped?: boolean
    changes: {new_val: T; old_val?: T}[]
}

/** Preserve the snapshots used by booking locks without mutating driver results. */
export function withSnapshots<T extends Document>(stats: UpdateResult<T>, current: T | null, previous: T | null): UpdateResult<T> & MutationResult<T> {
    if (stats.modifiedCount > 0 && !current) {throw new Error('Document disappeared after update')}
    return {...stats, changes: current ? [{new_val: current, ...(previous && {old_val: previous})}] : []}
}
