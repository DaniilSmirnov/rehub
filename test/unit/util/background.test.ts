import {describe, expect, it, vi} from 'vitest'
import {background} from '../../../lib/util/background.ts'
import {DropReporter} from '../../../lib/util/drop-reporter.ts'
import type {Log} from '../../../lib/util/logger.ts'
import {partial} from '../support/partial.ts'

const logger = () => {
    const log = {error: vi.fn(), warn: vi.fn()}
    return Object.assign(partial<Log>(log), log)
}

describe('background', () => {
    it('logs a rejection instead of letting it escape', async() => {
        const log = logger()
        const unhandled = vi.fn()
        process.on('unhandledRejection', unhandled)
        try {
            background(log, 'saveDeviceStatus', Promise.reject(new Error('not primary')))
            await new Promise(resolve => setTimeout(resolve, 10))
        }
        finally {
            process.off('unhandledRejection', unhandled)
        }
        expect(unhandled).not.toHaveBeenCalled()
        expect(log.error).toHaveBeenCalledWith('%s failed: %s', 'saveDeviceStatus', 'not primary')
    })

    it('accepts a value that is not a promise', async() => {
        const log = logger()
        background(log, 'sync', undefined)
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(log.error).not.toHaveBeenCalled()
    })
})

describe('DropReporter', () => {
    it('reports drops once per destination and interval', () => {
        vi.useFakeTimers()
        try {
            const log = logger()
            const reporter = new DropReporter(log, 'Undeliverable to', 1000)
            for (let i = 0; i < 500; i++) {reporter.drop('websocket', new Error('Operation was not possible or timed out'))}
            reporter.drop('api', new Error('Host unreachable'))
            expect(log.warn).not.toHaveBeenCalled()
            vi.advanceTimersByTime(1000)
            expect(log.warn).toHaveBeenCalledTimes(2)
            expect(log.warn).toHaveBeenCalledWith('%s %s: %s message(s) dropped (%s)', 'Undeliverable to', 'websocket', 500,
                'Operation was not possible or timed out')
            vi.advanceTimersByTime(1000)
            expect(log.warn).toHaveBeenCalledTimes(2)
            reporter.close()
        }
        finally {
            vi.useRealTimers()
        }
    })
})
