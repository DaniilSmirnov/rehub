import * as apiutil from '../util/apiutil.js'
import {compactId} from '../util/id.js'
import type {GroupDocument, GroupTaskType} from './documents.js'
import db from './index.js'
import {afterCommit, withTransaction} from './transaction.js'

// The schedule of a group (when it turns active, when a window or the whole booking runs out) is
// kept as documents in `groupTasks`, one per transition, rewritten in the transaction of every
// group write. Any api replica may run a due task (handlers/group/scheduler.ts): it claims the
// task with a lease and runs it in a transaction that also deletes the task, so a transition
// happens once even with several replicas or a replica dying half way.

export type GroupJob = 'activate' | 'trim' | 'unactivate' | 'delete' | 'renewOrigin'

export interface PlannedTask {
    type: GroupTaskType
    dueAt: number
    job: GroupJob
    windowIndex?: number
}

type PlanInput = Pick<GroupDocument, 'id' | 'class' | 'dates' | 'repetitions' | 'isActive'>

/**
 * What has to happen to the group and when, as seen at `now`. Pure: a task replays it for the
 * time it was planned at, to run the job that was decided then (and nothing, when the group has
 * changed since and the plan no longer holds).
 */
export const planGroupTasks = (group: PlanInput, now: number): PlannedTask[] => {
    if (!group.dates?.length) {
        return []
    }

    const isOrigin = apiutil.isOriginGroup(group.class)
    const lastWindow = group.dates[group.dates.length - 1]

    // The booking is over (or, for an origin group, its lifetime runs out then)
    if (isOrigin || now >= lastWindow.stop.getTime()) {
        return [{
            type: 'EXPIRE_GROUP',
            dueAt: lastWindow.stop.getTime(),
            job: isOrigin ? 'renewOrigin' : 'delete'
        }]
    }

    const tasks: PlannedTask[] = []
    if (group.class !== apiutil.ONCE) {
        // Windows beyond the remaining repetitions that have already passed are cut off
        const windowIndex = group.dates.findIndex((w, i) => i > group.repetitions - 1 && now < w.stop.getTime())
        if (windowIndex > 0) {
            tasks.push({
                type: 'TRIM_WINDOWS',
                dueAt: group.dates[windowIndex - 1].stop.getTime(),
                job: 'trim',
                windowIndex
            })
        }
    }

    const window = group.dates[0]
    if (now < window.stop.getTime() && !group.isActive) {
        tasks.push({type: 'ACTIVATE', dueAt: window.start.getTime(), job: 'activate'})
    }

    tasks.push({
        type: 'EXPIRE_WINDOW',
        dueAt: window.stop.getTime(),
        job: group.class === apiutil.ONCE || group.dates.length === 1 ? 'delete' : 'unactivate'
    })
    return tasks
}

export const taskId = (groupId: string, type: GroupTaskType) => `${groupId}:${type}`

// The scheduler of this process wakes up when a commit here changes a schedule
const localSchedulers = new Set<() => void>()
export const onTasksChanged = (kick: () => void) => {
    localSchedulers.add(kick)
    return () => {
        localSchedulers.delete(kick)
    }
}
const kickLocalSchedulers = () => localSchedulers.forEach(kick => kick())

/** Rewrites the tasks of a group from its current state (none once it is gone or pending). */
export const replanGroup = (groupId: string, now = Date.now()) => withTransaction(async() => {
    const group = await db.groups.findOne({id: groupId})
    const planned = group && group.state !== apiutil.PENDING ? planGroupTasks(group, now) : []
    const tasks = db.collection('groupTasks')

    await tasks.deleteMany({groupId, _id: {$nin: planned.map(task => taskId(groupId, task.type))}})
    for (const task of planned) {
        await tasks.updateOne(
            {_id: taskId(groupId, task.type)},
            {
                $set: {
                    groupId,
                    type: task.type,
                    dueAt: new Date(task.dueAt),
                    plannedAt: new Date(now),
                    token: compactId(),
                    leaseUntil: new Date(0),
                    owner: null,
                    attempts: 0
                }
            },
            {upsert: true}
        )
    }
    afterCommit(kickLocalSchedulers)
    return planned
})

/** Rebuilds the whole schedule: on startup, and to take over groups planned by older versions. */
export const replanAllGroups = async(now = Date.now()) => {
    const groups = await db.groups.find({}, {projection: {id: 1}}).toArray()
    for (const group of groups) {
        await replanGroup(group.id, now)
    }
    await db.collection('groupTasks').deleteMany({groupId: {$nin: groups.map(group => group.id)}})
    return groups.length
}
