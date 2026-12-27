import express from 'express'
import type {AddressInfo} from 'node:net'
import type {Server} from 'node:http'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {createLoginRateLimit} from '../../../../lib/units/ratelimit/login.js'

describe('loginRateLimit', () => {
    let server: Server
    let base: string

    beforeEach(async() => {
        // A fresh limiter (and store) for every test
        const loginRateLimit = createLoginRateLimit()
        const app = express()
        app.post('/login', express.json(), loginRateLimit, (req, res) => {
            res.status(req.body.password === 'right' ? 200 : 400).json({})
        })
        server = app.listen(0)
        await new Promise(resolve => server.once('listening', resolve))
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/login`
    })
    afterEach(() => new Promise<void>(resolve => server.close(() => resolve())))

    const login = (username: string, password: string) => fetch(base, {
        method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({username, password})
    }).then(res => res.status)

    it('stops guessing after 10 failures for an account', async() => {
        for (let i = 0; i < 10; i++) {
            expect(await login('alice', 'wrong')).toBe(400)
        }
        expect(await login('alice', 'wrong')).toBe(429)
        expect(await login('alice', 'right')).toBe(429)
    })

    it('does not lock other accounts or count successful logins', async() => {
        for (let i = 0; i < 10; i++) {
            await login('alice', 'wrong')
        }
        expect(await login('bob', 'wrong')).toBe(400)
        for (let i = 0; i < 15; i++) {
            expect(await login('carol', 'right')).toBe(200)
        }
    })
})
