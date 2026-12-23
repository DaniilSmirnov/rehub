import {describe, expect, it} from 'vitest'
import {isEmail, limit, notEmpty, validateBody, ValidationError} from '../../../lib/util/requtil.js'

describe('requtil', () => {
    it('checks for empty values', () => {
        expect(notEmpty('x')).toBeNull()
        expect(notEmpty(0)).toBeNull()
        for (const value of ['', undefined, null]) {
            expect(notEmpty(value)).toBe('Invalid value')
        }
    })

    it('checks e-mail addresses', () => {
        for (const value of ['user@example.com', 'first.last+tag@sub.example.co']) {
            expect(isEmail(value)).toBeNull()
        }
        for (const value of ['user', 'user@host', 'a b@example.com', '@example.com', 'user@example.c', 42]) {
            expect(isEmail(value)).toBe('Invalid value')
        }
    })

    it('throws one error listing every failing field', () => {
        expect(() => validateBody({url: 'x'}, {url: [notEmpty]})).not.toThrow()
        try {
            validateBody(undefined, {url: [notEmpty], email: [isEmail]})
            expect.unreachable()
        }
        catch (err) {
            expect(err).toBeInstanceOf(ValidationError)
            expect((err as ValidationError).errors.map(e => e.param)).toEqual(['url', 'email'])
        }
    })

    it('runs at most the limit of handlers at once', async() => {
        let running = 0
        let peak = 0
        const run = limit(2, async() => {
            running++
            peak = Math.max(peak, running)
            await new Promise(resolve => setTimeout(resolve, 5))
            running--
        })
        for (let i = 0; i < 6; i++) {
            run()
        }
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(peak).toBe(2)
        expect(running).toBe(0)
    })
})
