import {describe, expect, it} from 'vitest'
import {planGroupTasks} from '../../../lib/db/group-tasks.ts'
import * as apiutil from '../../../lib/util/apiutil.ts'

const HOUR = 3_600_000
const window = (start: number, stop: number) => ({start: new Date(start), stop: new Date(stop)})

describe('planGroupTasks', () => {
    const now = Date.UTC(2026, 0, 1)

    it('activates a once group at its start and deletes it at its stop', () => {
        const tasks = planGroupTasks({id: 'g', class: apiutil.ONCE, repetitions: 0, isActive: false,
            dates: [window(now + HOUR, now + 2 * HOUR)]}, now)
        expect(tasks).toEqual([
            {type: 'ACTIVATE', dueAt: now + HOUR, job: 'activate'},
            {type: 'EXPIRE_WINDOW', dueAt: now + 2 * HOUR, job: 'delete'},
        ])
    })

    it('does not activate an active group again', () => {
        const tasks = planGroupTasks({id: 'g', class: apiutil.ONCE, repetitions: 0, isActive: true,
            dates: [window(now - HOUR, now + HOUR)]}, now)
        expect(tasks.map(task => task.type)).toEqual(['EXPIRE_WINDOW'])
    })

    it('ends a window of a repeating group without deleting it', () => {
        const tasks = planGroupTasks({id: 'g', class: 'daily', repetitions: 2, isActive: true,
            dates: [window(now - HOUR, now + HOUR), window(now + 23 * HOUR, now + 25 * HOUR)]}, now)
        expect(tasks).toEqual([{type: 'EXPIRE_WINDOW', dueAt: now + HOUR, job: 'unactivate'}])
    })

    it('deletes a booking whose last window is over', () => {
        const tasks = planGroupTasks({id: 'g', class: 'daily', repetitions: 1, isActive: true,
            dates: [window(now - 3 * HOUR, now - 2 * HOUR), window(now - 2 * HOUR, now - HOUR)]}, now)
        expect(tasks).toEqual([{type: 'EXPIRE_GROUP', dueAt: now - HOUR, job: 'delete'}])
    })

    it('renews an origin group when its lifetime runs out', () => {
        const tasks = planGroupTasks({id: 'g', class: apiutil.BOOKABLE, repetitions: 0, isActive: true,
            dates: [window(now - HOUR, now + HOUR)]}, now)
        expect(tasks).toEqual([{type: 'EXPIRE_GROUP', dueAt: now + HOUR, job: 'renewOrigin'}])
    })

    it('plans nothing for a group without dates', () => {
        expect(planGroupTasks({id: 'g', class: apiutil.ONCE, repetitions: 0, isActive: false, dates: []}, now)).toEqual([])
    })

    // A task replays the plan for the time it was made: the same input gives the same job
    it('is deterministic for the time of the plan', () => {
        const group = {id: 'g', class: 'daily', repetitions: 2, isActive: false,
            dates: [window(now + HOUR, now + 2 * HOUR), window(now + 25 * HOUR, now + 26 * HOUR)]}
        expect(planGroupTasks(group, now)).toEqual(planGroupTasks(structuredClone(group), now))
    })
})
