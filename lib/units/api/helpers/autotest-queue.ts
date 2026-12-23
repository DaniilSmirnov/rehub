/**
 * Waiting queue for /autotests: a run that asks for more free devices than there
 * are can wait for them instead of failing at once.
 *
 * Waiters are served in arrival order. On every tick the queue looks for the first
 * waiter whose request can be met now and lets that one go; one per tick, so that
 * the next waiter sees the devices the previous one took. A waiter whose filters
 * match nothing free does not hold up those behind it.
 *
 * The queue lives in one API process: with several API instances each has its own.
 */
import {randomUUID} from 'node:crypto'

export type WaitResult = 'ready' | 'timeout' | 'cancelled'

export interface WaitRequest {
    email: string
    run?: string
    amount: number
    needAmount: boolean
    groups: string[]
    filters: Record<string, unknown>
}

export interface QueueEntry {
    id: string
    position: number
    email: string
    run?: string
    amount: number
    needAmount: boolean
    filters: Record<string, unknown>
    waitingSince: number
}

interface Waiter extends WaitRequest {
    id: string
    waitingSince: number
    deadline: number
    resolve: (result: WaitResult) => void
}

export type CountFree = (groups: string[], filters: Record<string, unknown>) => Promise<number>

export class AutotestQueue {
    private readonly waiters: Waiter[] = []
    private timer: ReturnType<typeof setTimeout> | null = null
    private ticking = false

    constructor(
        private readonly countFree: CountFree,
        private readonly intervalMs = 2000,
        private readonly now: () => number = Date.now
    ) {}

    get size(): number {
        return this.waiters.length
    }

    /** Resolves 'ready' when the request can be met, or 'timeout'/'cancelled'. */
    wait(request: WaitRequest, timeoutMs: number, signal?: AbortSignal): Promise<WaitResult> {
        if (signal?.aborted) {
            return Promise.resolve('cancelled')
        }
        return new Promise<WaitResult>((resolve) => {
            const waiter: Waiter = {
                ...request,
                id: randomUUID(),
                waitingSince: this.now(),
                deadline: this.now() + timeoutMs,
                resolve: (result) => {
                    this.remove(waiter.id)
                    signal?.removeEventListener('abort', onAbort)
                    resolve(result)
                },
            }
            const onAbort = () => waiter.resolve('cancelled')
            signal?.addEventListener('abort', onAbort, {once: true})
            this.waiters.push(waiter)
            this.schedule(0)
        })
    }

    list(): QueueEntry[] {
        return this.waiters.map((waiter, index) => ({
            id: waiter.id,
            position: index + 1,
            email: waiter.email,
            run: waiter.run,
            amount: waiter.amount,
            needAmount: waiter.needAmount,
            filters: waiter.filters,
            waitingSince: waiter.waitingSince,
        }))
    }

    /** Wakes the queue now, e.g. after devices were released. */
    poke(): void {
        this.schedule(0)
    }

    /** One pass over the queue; exposed for tests. */
    async tick(): Promise<void> {
        if (this.ticking) {
            return
        }
        this.ticking = true
        try {
            const now = this.now()
            for (const waiter of [...this.waiters]) {
                if (now >= waiter.deadline) {
                    waiter.resolve('timeout')
                }
            }
            for (const waiter of [...this.waiters]) {
                let free: number
                try {
                    free = await this.countFree(waiter.groups, waiter.filters)
                }
                catch {
                    continue
                }
                if (free >= (waiter.needAmount ? waiter.amount : 1)) {
                    waiter.resolve('ready')
                    break
                }
            }
        }
        finally {
            this.ticking = false
            if (this.waiters.length) {
                this.schedule(this.intervalMs)
            }
        }
    }

    private remove(id: string): void {
        const index = this.waiters.findIndex((waiter) => waiter.id === id)
        if (index >= 0) {
            this.waiters.splice(index, 1)
        }
        if (!this.waiters.length && this.timer) {
            clearTimeout(this.timer)
            this.timer = null
        }
    }

    private schedule(delay: number): void {
        if (this.timer) {
            if (delay > 0) {
                return
            }
            clearTimeout(this.timer)
        }
        this.timer = setTimeout(() => {
            this.timer = null
            void this.tick()
        }, delay)
        this.timer.unref?.()
    }
}
