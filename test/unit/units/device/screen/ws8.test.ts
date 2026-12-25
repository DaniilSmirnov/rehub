import {describe, expect, it} from 'vitest'
import type {AddressInfo} from 'node:net'
import {WebSocket, WebSocketServer} from 'ws'

// ws 8's ES module entry has no WebSocket.Server: the screen streams import WebSocketServer
describe('ws 8', () => {
    it('serves the screen streams through the named exports', async() => {
        const wss = new WebSocketServer({port: 0, perMessageDeflate: false})
        await new Promise(resolve => wss.once('listening', resolve))
        const received = new Promise<string>(resolve => wss.once('connection', ws => {
            ws.once('message', data => resolve(String(data)))
        }))
        const client = new WebSocket(`ws://127.0.0.1:${(wss.address() as AddressInfo).port}`)
        await new Promise(resolve => client.once('open', resolve))
        client.send('size 720x1280')
        expect(await received).toBe('size 720x1280')
        expect(WebSocket.OPEN).toBe(1)
        client.close()
        await new Promise(resolve => wss.close(resolve))
    })
})
