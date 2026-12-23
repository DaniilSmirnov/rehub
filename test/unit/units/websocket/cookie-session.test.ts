import {IncomingMessage} from 'node:http'
import {Socket as NetSocket} from 'node:net'
import type {Socket} from 'socket.io'
import {describe, expect, it} from 'vitest'
import cookieSession from '../../../../lib/units/websocket/middleware/cookieSession.js'

describe('websocket cookie session adapter', () => {
    it('adapts a native upgrade request without requiring Express request casts', async() => {
        const request = new IncomingMessage(new NetSocket())
        request.headers = {}
        request.url = '/socket.io/'
        request.method = 'GET'
        const middleware = cookieSession({name: 'session', keys: ['test-secret']})
        await new Promise<void>((resolve, reject) => {
            middleware({request} as Socket, error => error ? reject(error) : resolve())
        })
        expect(Reflect.get(request, 'session')).toBeDefined()
        request.socket.destroy()
    })
})
