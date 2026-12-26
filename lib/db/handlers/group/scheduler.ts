import {errorStack as caughtErrorStack} from '../../../util/validation.js'
import * as Sentry from '@sentry/node'
import * as apiutil from '../../../util/apiutil.js'
import logger from '../../../util/logger.js'
import AllModel from '../../models/all/index.js'
import DeviceModel from '../../models/device/index.js'
import GroupModel from '../../models/group/index.js'
import db from '../../index.js'

import * as _mongo from 'mongodb'
import { GroupDocument } from '../../documents.ts'
import UserModel from '../../models/user/index.js'

const log = logger.createLogger('groups-scheduler')

const debounce = <Args extends unknown[]>(fn: (...args: Args) => unknown, wait?: number) => {
    let timeout: NodeJS.Timeout | undefined
    return (...args: Args) => {
        clearTimeout(timeout)
        timeout = setTimeout(() => fn(...args), wait)
    }
}

export default class GroupsScheduler {
    declare changeStream: _mongo.ChangeStream<GroupDocument>

    currentTimeout: NodeJS.Timeout | null = null
    taskQueue: symbol[] = []
    scheduledTasks = new Map()

    /** @type {_mongo.Collection<_mongo.Document>} */
    declare groupsClient: _mongo.Collection<GroupDocument>

    setScheduledTask({groupId, type, time = 0, job}: {groupId: string; type: string; time?: number; job: (group: GroupDocument) => unknown}) {
        // A task already due runs now and only now: queueing it as well ran its job twice,
        // e.g. counting one expired repetition off twice
        if (Date.now() >= time) {
            void this.processTask({groupId, type, time, job})
            return
        }

        const key = Symbol()
        this.scheduledTasks.set(key, {groupId, type, time, job})
        for (const i in this.taskQueue) {
            if (this.scheduledTasks.get(this.taskQueue[i])?.time > time) {

                this.taskQueue.push(key, ...this.taskQueue.splice(Number(i), this.taskQueue.length - Number(i)))
                return
            }
        }
        this.taskQueue.push(key)
    }

    scheduleNextTask(): void {
        if (this.currentTimeout) {
            clearTimeout(this.currentTimeout)
            this.currentTimeout = null
        }

        if (!this.taskQueue?.length || !this.scheduledTasks.size) {
            log.debug('No tasks to schedule')
            return
        }

        const [key] = this.taskQueue.splice(0, 1)
        const task = this.scheduledTasks.get(key)

        const now = Date.now()
        const delay = Math.max(0, task.time - now)
        if (delay >= apiutil.ONE_YEAR) {
            this.scheduledTasks.delete(key)
            return this.scheduleNextTask()
        }

        log.info(
            `Scheduling next task ${
                task.type
            } for group ${
                task.groupId
            } in ${
                Math.floor(delay / 1000)
            }s`
        )


        // processTask catches its own errors, so the chain always reaches the next task
        this.currentTimeout = setTimeout(() => {
            this.scheduledTasks.delete(key)
            void this.processTask(task).then(() => this.scheduleNextTask())
        }, delay)
    }

    async processTask(task: {groupId: string; type: string; time?: number; job: (group: GroupDocument) => unknown}) {
        try {
            const group = await GroupModel.getGroup(task.groupId)
            if (!group) {
                return
            }

            log.info(`Processing task ${task.type} for group ${task.groupId} \n${JSON.stringify(group, null, 2)}!\n\n`)

            return await task.job(group)
        }
        catch (err: unknown) {
            Sentry.captureException(err)

            log.error(`Error processing task ${task.type} for group ${task.groupId}:`, caughtErrorStack(err) || err)
        }
    }

    processGroup(group: GroupDocument) {
        if (!group.dates?.length) {
            log.warn(`Dates list is empty in group with id "${group.id}"`)
            return
        }

        const now = Date.now()
        const groupId = group.id
        const isOrigin = apiutil.isOriginGroup(group.class)
        const lastWindow = group.dates[group.dates.length - 1]

        if (now >= lastWindow.stop.getTime()) {
            this.setScheduledTask({
                groupId, type: 'HANDLE_EXPIRED_GROUP_WINDOW',
                time: lastWindow.stop.getTime(),
                job: (group: GroupDocument) => isOrigin ?
                    this.updateOriginGroupLifetime(group) :
                    this.deleteUserGroup(group)
            })
            return
        }

        if (isOrigin) {
            return
        }

        if (group.class !== apiutil.ONCE) {
            const windowIndex = group.dates.findIndex((w, i) => i > group.repetitions - 1 && now < w.stop.getTime())
            if (windowIndex > 0) { // only immediately update length of group.dates
                this.setScheduledTask({
                    groupId, type: 'HANDLE_EXPIRED_GROUP_WINDOW',
                    time: group.dates[windowIndex - 1].stop.getTime(),
                    job: (group: GroupDocument) => this.updateGroupDates(group, windowIndex, group.isActive)
                })
                group.dates.slice(windowIndex)
            }
        }

        const window = group.dates[0]
        const isLastRepetition = group.dates.length === 1

        if (now < window.stop.getTime() && !group.isActive) { // if not, then the next task onExpire will be executed immediately
            this.setScheduledTask({
                groupId, type: 'ACTIVATE_GROUP',
                time: window.start.getTime(),
                job: this.doBecomeActiveGroup
            })
        }

        this.setScheduledTask({
            groupId, type: 'HANDLE_EXPIRED_GROUP_WINDOW',
            time: window.stop.getTime(),
            job: (group: GroupDocument) => (
                group.class === apiutil.ONCE || isLastRepetition
            ) ? this.deleteUserGroup(group) : this.doBecomeUnactiveGroup(group)
        })
    }

    genIndexesLoop = () => setTimeout(() => {
        DeviceModel.generateIndexes().catch((err: unknown) =>
            log.error('Unable to generate device indexes: %s', caughtErrorStack(err)))
        this.genIndexesLoop()
    }, apiutil.ONE_HOUR * 8)

    doBecomeActiveGroup = (group: GroupDocument) => Promise.all([
        db.groups.updateOne({id: group.id}, {$set: {isActive: true}}),
        AllModel.updateDevicesCurrentGroup(group.devices, group)
    ])

    doBecomeUnactiveGroup = (group: GroupDocument, windowIndex = 0) =>
        this.updateGroupDates(group, windowIndex, true)

    updateOriginGroupLifetime(group: GroupDocument) {
        const now = Date.now()
        return this.groupsClient.updateOne({id: group.id}, {
            $set: {
                dates: [{
                    start: new Date(now),
                    stop: new Date(Math.max(
                        now + (group.dates[0].stop.getTime() - group.dates[0].start.getTime())
                        , apiutil.ONE_HOUR
                    ))
                }]
            }
        }).then(() => this.scheduleAllGroupsTasks())
    }

    deleteUserGroup(group: GroupDocument) {
        return GroupModel.deleteUserGroup(group.id)
    }

    async updateGroupDates(group: GroupDocument, windowIndex: number, isActive: boolean) {
        const repetitions = group.repetitions - (windowIndex)
        const dates = group.dates.slice(windowIndex)
        const duration = group.devices.length * (dates[0].stop.getTime() - dates[0].start.getTime()) * (repetitions + 1)

        try {
            await this.groupsClient.updateOne({id: group.id}, {
                $set: {
                    dates: dates,
                    repetitions: repetitions,
                    duration: duration,
                    isActive: isActive,
                    state: apiutil.READY
                }
            })

            if (!isActive && group.devices?.length) {
                await AllModel.updateDevicesCurrentGroupFromOrigin(group.devices)
            }

            await UserModel.updateUserGroupDuration(group.owner.email, group.duration, duration)
            await this.scheduleAllGroupsTasks()
        }
        catch (err: unknown) {
            throw err
        }
    }

    scheduleAllGroupsTasks = debounce(() => Sentry.startSpan(
        {name: 'groups-engine scheduler'},
        async() => {
            try {
                const groups = await GroupModel.getReadyGroupsOrderByIndex('startTime')
                this.scheduledTasks.clear()
                this.taskQueue = []

                await Promise.all(groups?.map((group) => this.processGroup(group)) || [])

                this.scheduleNextTask()
            }
            catch (err: unknown) {
                Sentry.captureException(err)

                log.error('Error loading groups and scheduling tasks:', caughtErrorStack(err) || err)
            }
        }), 3000)

    async init() {
        try {
            await db.connect()
            this.groupsClient = db.collection('groups')

            await AllModel.unlockBookingObjects()
            await this.scheduleAllGroupsTasks()
        }
        catch (err: unknown) {
            throw err
        }
    }

    async listen() {
        try {
            if (!this.groupsClient) {
                await this.init()
            }

            await this.setupChangeStream()
            this.genIndexesLoop()
        }
        catch (err: unknown) {
            throw err
        }
    }

    private reconnectTimer?: NodeJS.Timeout

    // A stream that closes or fails (failover, a lost resume token) is replaced once. Passing the
    // method itself to setTimeout lost `this`, so the scheduler never got its stream back.
    private reconnectChangeStream = (stream?: _mongo.ChangeStream<GroupDocument>) => {
        if (this.reconnectTimer || (stream && stream !== this.changeStream)) {return}
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = undefined
            void this.setupChangeStream()
        }, 5000)
    }

    async setupChangeStream() {
        try {
            const stream = this.changeStream = this.groupsClient.watch()

            stream.on('change', (change) => {
                log.info('Detected change in groups collection:', change.operationType)

                // Reload all groups and reschedule (debounced)
                this.scheduleAllGroupsTasks()
            })

            stream.on('error', (error) => {
                Sentry.captureException(error)
                log.error('Error in change stream:', error)
                void stream.close().catch(() => {})
                this.reconnectChangeStream(stream)
            })

            stream.on('close', () => {
                log.warn('Change stream closed, attempting to reconnect')
                this.reconnectChangeStream(stream)
            })

            log.info('MongoDB change stream set up successfully')
        }
        catch (err: unknown) {
            Sentry.captureException(err)

            log.error('Error setting up change stream:', caughtErrorStack(err) || err)

            this.reconnectChangeStream()
        }
    }
}
