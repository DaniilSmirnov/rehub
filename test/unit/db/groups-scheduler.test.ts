import {describe, expect, it, vi} from 'vitest'
import GroupsScheduler from '../../../lib/db/handlers/group/scheduler.ts'

describe('GroupsScheduler', () => {
    // Queued as well, a due task ran its job twice: an expired repetition was counted off twice
    it('runs a task that is already due once, without queueing it', () => {
        const scheduler = new GroupsScheduler()
        const processTask = vi.spyOn(scheduler, 'processTask').mockResolvedValue(undefined)
        scheduler.setScheduledTask({groupId: 'g1', type: 'HANDLE_EXPIRED_GROUP_WINDOW', time: Date.now() - 1000, job: () => undefined})
        expect(processTask).toHaveBeenCalledTimes(1)
        expect(scheduler.taskQueue).toHaveLength(0)
        expect(scheduler.scheduledTasks.size).toBe(0)
    })

    it('queues a future task in time order', () => {
        const scheduler = new GroupsScheduler()
        const processTask = vi.spyOn(scheduler, 'processTask').mockResolvedValue(undefined)
        const now = Date.now()
        scheduler.setScheduledTask({groupId: 'late', type: 'ACTIVATE_GROUP', time: now + 20_000, job: () => undefined})
        scheduler.setScheduledTask({groupId: 'early', type: 'ACTIVATE_GROUP', time: now + 10_000, job: () => undefined})
        expect(processTask).not.toHaveBeenCalled()
        expect(scheduler.taskQueue.map(key => scheduler.scheduledTasks.get(key).groupId)).toEqual(['early', 'late'])
    })
})
