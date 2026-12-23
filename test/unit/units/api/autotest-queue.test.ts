import {describe, expect, it, vi} from 'vitest'
import {AutotestQueue} from '../../../../lib/units/api/helpers/autotest-queue.js'

const request = (email: string, amount = 1, needAmount = false, filters: Record<string, unknown> = {}) =>
    ({email, amount, needAmount, groups: ['g'], filters})

describe('AutotestQueue', () => {
    it('lets a waiter go once enough devices are free', async () => {
        let free = 0
        const queue = new AutotestQueue(async () => free, 60_000)
        const result = queue.wait(request('a', 2, true), 10_000)
        await queue.tick()
        expect(queue.size).toBe(1)
        free = 1
        await queue.tick()
        expect(queue.size).toBe(1)
        free = 2
        await queue.tick()
        await expect(result).resolves.toBe('ready')
        expect(queue.size).toBe(0)
    })

    it('without need_amount, one free device is enough', async () => {
        const queue = new AutotestQueue(async () => 1, 60_000)
        const result = queue.wait(request('a', 5), 10_000)
        await queue.tick()
        await expect(result).resolves.toBe('ready')
    })

    it('serves in arrival order, one per tick', async () => {
        const queue = new AutotestQueue(async () => 3, 60_000)
        const order: string[] = []
        void queue.wait(request('a'), 10_000).then(() => order.push('a'))
        void queue.wait(request('b'), 10_000).then(() => order.push('b'))
        expect(queue.list().map((entry) => [entry.position, entry.email])).toEqual([[1, 'a'], [2, 'b']])
        await queue.tick()
        await Promise.resolve()
        expect(order).toEqual(['a'])
        await queue.tick()
        await Promise.resolve()
        expect(order).toEqual(['a', 'b'])
    })

    it('does not let a waiter whose filters match nothing hold up the others', async () => {
        const queue = new AutotestQueue(async (_groups, filters) => (filters.model === 'rare' ? 0 : 1), 60_000)
        const rare = queue.wait(request('a', 1, false, {model: 'rare'}), 10_000)
        const common = queue.wait(request('b'), 10_000)
        await queue.tick()
        await expect(common).resolves.toBe('ready')
        expect(queue.list().map((entry) => entry.email)).toEqual(['a'])
        void rare
    })

    it('times out', async () => {
        let now = 0
        const queue = new AutotestQueue(async () => 0, 60_000, () => now)
        const result = queue.wait(request('a'), 5_000)
        now = 5_000
        await queue.tick()
        await expect(result).resolves.toBe('timeout')
        expect(queue.size).toBe(0)
    })

    it('leaves when the client goes away', async () => {
        const queue = new AutotestQueue(async () => 0, 60_000)
        const aborted = new AbortController()
        const result = queue.wait(request('a'), 10_000, aborted.signal)
        aborted.abort()
        await expect(result).resolves.toBe('cancelled')
        expect(queue.size).toBe(0)
    })

    it('keeps waiting when counting fails', async () => {
        const count = vi.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValue(1)
        const queue = new AutotestQueue(count, 60_000)
        const result = queue.wait(request('a'), 10_000)
        await queue.tick()
        expect(queue.size).toBe(1)
        await queue.tick()
        await expect(result).resolves.toBe('ready')
    })
})
