import * as Sentry from '@sentry/node'
import * as apiutil from '../../../util/apiutil.js'
import {compactId} from '../../../util/id.js'
import logger from '../../../util/logger.js'
import {errorMessage, errorStack} from '../../../util/validation.js'
import type {GroupDocument, GroupTaskDocument} from '../../documents.js'
import {onTasksChanged, planGroupTasks, replanAllGroups, replanGroup, type PlannedTask} from '../../group-tasks.js'
import db from '../../index.js'
import AllModel from '../../models/all/index.js'
import GroupModel from '../../models/group/index.js'
import UserModel from '../../models/user/index.js'
import {withTransaction} from '../../transaction.js'

const log = logger.createLogger('groups-scheduler')

// A claimed task is ours for this long; a replica that dies holding it delays it by as much
const LEASE_MS = 60_000
// Tasks another replica plans are picked up within this
const IDLE_POLL_MS = 5_000
const MAX_RETRY_MS = 10 * 60_000

const sleep = (ms: number, wake: {resolve?: () => void}) => new Promise<void>(resolve => {
    const timer = setTimeout(done, ms)
    function done() {
        clearTimeout(timer)
        wake.resolve = undefined
        resolve()
    }
    wake.resolve = done
})

export default class GroupsScheduler {
    readonly owner = compactId()
    private stopped = true
    private wake: {resolve?: () => void} = {}
    private loop?: Promise<void>
    private unsubscribe?: () => void

    /** Claims the earliest due task that nobody holds. */
    async claimNext(now = Date.now()): Promise<GroupTaskDocument | null> {
        return db.collection('groupTasks').findOneAndUpdate(
            {dueAt: {$lte: new Date(now)}, leaseUntil: {$lte: new Date(now)}},
            {$set: {leaseUntil: new Date(now + LEASE_MS), owner: this.owner}},
            {sort: {dueAt: 1}, returnDocument: 'after'}
        )
    }

    /**
     * Runs a claimed task in one transaction with deleting it. A task replanned meanwhile (its
     * token changed) is left to its new plan; a write conflict with that replan makes MongoDB
     * retry the transaction, which then sees the new token.
     */
    async runTask(task: GroupTaskDocument): Promise<void> {
        try {
            await withTransaction(async() => {
                const tasks = db.collection('groupTasks')
                const current = await tasks.findOne({_id: task._id, token: task.token, owner: this.owner})
                if (!current) {
                    return
                }

                const group = await GroupModel.getGroup(task.groupId)
                const planned = group && planGroupTasks(group, task.plannedAt.getTime())
                    .find(p => p.type === task.type && p.dueAt === task.dueAt.getTime())
                if (group && planned) {
                    log.info('Running %s (%s) for group %s', task.type, planned.job, task.groupId)
                    await this.runJob(planned, group)
                }

                await tasks.deleteOne({_id: task._id, token: task.token})
                const next = await replanGroup(task.groupId)
                // A job must move the group on. Planned again for the same moment, it would run in
                // a loop: drop it and say so
                if (next.some(p => p.type === task.type && p.dueAt === task.dueAt.getTime())) {
                    log.warn('Group %s still needs %s after running it; dropping the task', task.groupId, task.type)
                    await tasks.deleteOne({_id: task._id})
                }
            })
        }
        catch (err: unknown) {
            Sentry.captureException(err)
            const attempts = task.attempts + 1
            const retryIn = Math.min(2 ** attempts * 1000, MAX_RETRY_MS)
            log.error('Task %s for group %s failed (attempt %s), retrying in %ss: %s',
                task.type, task.groupId, attempts, retryIn / 1000, errorStack(err) || errorMessage(err))
            await db.collection('groupTasks').updateOne(
                {_id: task._id, token: task.token},
                {$set: {leaseUntil: new Date(Date.now() + retryIn), owner: null, attempts}}
            ).catch(() => undefined)
        }
    }

    runJob(task: PlannedTask, group: GroupDocument): Promise<unknown> {
        switch (task.job) {
        case 'activate':
            return this.doBecomeActiveGroup(group)
        case 'trim':
            return this.updateGroupDates(group, task.windowIndex ?? 0, group.isActive)
        case 'unactivate':
            return this.doBecomeUnactiveGroup(group)
        case 'delete':
            return GroupModel.deleteUserGroup(group.id)
        case 'renewOrigin':
            return this.updateOriginGroupLifetime(group)
        }
    }

    doBecomeActiveGroup = async(group: GroupDocument) => {
        await db.groups.updateOne({id: group.id}, {$set: {isActive: true}})
        await AllModel.updateDevicesCurrentGroup(group.devices, {...group, isActive: true})
    }

    // The window is over: the group gives its devices back until its next window starts
    doBecomeUnactiveGroup = (group: GroupDocument) =>
        this.updateGroupDates(group, 1, false)

    async updateOriginGroupLifetime(group: GroupDocument) {
        const now = Date.now()
        await db.groups.updateOne({id: group.id}, {
            $set: {
                dates: [{
                    start: new Date(now),
                    stop: new Date(now + Math.max(
                        group.dates[0].stop.getTime() - group.dates[0].start.getTime(),
                        apiutil.ONE_HOUR
                    ))
                }]
            }
        })
    }

    async updateGroupDates(group: GroupDocument, windowIndex: number, isActive: boolean) {
        const repetitions = Math.max(group.repetitions - windowIndex, 0)
        const dates = group.dates.slice(windowIndex)
        if (!dates.length) {
            return GroupModel.deleteUserGroup(group.id)
        }
        const duration = group.devices.length * (dates[0].stop.getTime() - dates[0].start.getTime()) * (repetitions + 1)

        await db.groups.updateOne({id: group.id}, {
            $set: {
                dates,
                repetitions,
                duration,
                isActive,
                state: apiutil.READY
            }
        })

        if (!isActive && group.devices?.length) {
            await AllModel.updateDevicesCurrentGroupFromOrigin(group.devices)
        }

        await UserModel.updateUserGroupDuration(group.owner.email, group.duration, duration)
    }

    private async work() {
        let failures = 0
        while (!this.stopped) {
            let delay = IDLE_POLL_MS
            try {
                const task = await this.claimNext()
                if (task) {
                    await this.runTask(task)
                    failures = 0
                    continue
                }
                const [next] = await db.collection('groupTasks')
                    .find({}, {sort: {dueAt: 1}, limit: 1, projection: {dueAt: 1, leaseUntil: 1}})
                    .toArray()
                if (next) {
                    const at = Math.max(next.dueAt.getTime(), next.leaseUntil.getTime())
                    delay = Math.min(Math.max(at - Date.now(), 10), IDLE_POLL_MS)
                }
                if (failures) {
                    log.info('Groups scheduler recovered')
                }
                failures = 0
            }
            catch (err: unknown) {
                failures++
                delay = Math.min(1000 * 2 ** failures, 30_000)
                if (failures === 1 || delay === 30_000) {
                    log.warn('Groups scheduler failed (%s), retrying in %sms', errorMessage(err), delay)
                }
            }
            await sleep(delay, this.wake)
        }
    }

    /** Rebuilds the schedule from the groups, then runs due tasks until stopped. */
    async start() {
        if (!this.stopped) {
            return
        }
        this.stopped = false
        await db.connect()
        await AllModel.unlockBookingObjects()
        const groups = await replanAllGroups()
        log.info('Planned the tasks of %s group(s)', groups)
        this.unsubscribe = onTasksChanged(() => this.wake.resolve?.())
        this.loop = this.work()
    }

    async stop() {
        this.stopped = true
        this.unsubscribe?.()
        this.wake.resolve?.()
        await this.loop
    }
}
