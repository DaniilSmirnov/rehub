import {EventEmitter} from 'node:events'
import {beforeEach, describe, expect, it, vi} from 'vitest'
const state = vi.hoisted(() => ({handler: null as any, web: vi.fn()}))
vi.mock('node:http', () => ({default: {createServer: (handler: any) => {
    state.handler = handler
    return Object.assign(new EventEmitter(), {listen: (_port: number, done: Function) => done()})
}}}))
vi.mock('http-proxy', () => ({default: {createProxyServer: () => Object.assign(new EventEmitter(), {web: state.web})}}))
vi.mock('../../../../../lib/units/ios-device/plugins/wda/client.js', () => ({default: {consume() {}}}))
vi.mock('../../../../../lib/units/base-device/support/connector.js', () => ({default: {consume() {}}, DEVICE_TYPE: {IOS: 1}}))
vi.mock('../../../../../lib/units/base-device/plugins/group.js', () => ({default: {consume() {}}}))
vi.mock('../../../../../lib/units/base-device/support/urlformat.js', () => ({default: {consume() {}}}))
import plugin from '../../../../../lib/units/ios-device/plugins/wda/connect.js'
import * as jwt from '../../../../../lib/util/jwtutil.js'
const secret = 'secret'
beforeEach(() => vi.clearAllMocks())
describe.each([false, true])('WDA proxy authorization (silent: %s)', silent => {
    const setup = async () => {
        let handlers: any
        const connector = {init: (value: any) => {handlers = value.handlers}, stop: vi.fn()}
        const group = Object.assign(new EventEmitter(), {get: vi.fn(async () => ({email: 'owner'})), keepalive: vi.fn()})
        const init = await plugin.invoke({silent, serial: 's1', connectPort: 8100, connectUrlPattern: 'http://localhost:8100', secret}, {baseUrl: 'http://wda'}, () => 'http://proxy', connector, group)
        init()
        await handlers.start()
        return {group, connector}
    }
    it.each([undefined, {email: 'other'}, {email: 'owner', watch: 's1'}])('rejects requests without full owner credentials: %j', async payload => {
        await setup()
        const token = payload && jwt.encode({payload, secret})
        const res = {writeHead: vi.fn(), end: vi.fn()}
        await state.handler({headers: token ? {authorization: `Bearer ${token}`} : {}}, res)
        expect(res.writeHead).toHaveBeenCalledWith(403)
        expect(state.web).not.toHaveBeenCalled()
    })
    it('forwards an authenticated owner request and renews activity', async () => {
        const {group} = await setup()
        const req = {headers: {authorization: `Bearer ${jwt.encode({payload: {email: 'owner'}, secret})}`}}
        const res = {writeHead: vi.fn(), end: vi.fn()}
        await state.handler(req, res)
        expect(state.web).toHaveBeenCalledWith(req, res)
        expect(group.keepalive).toHaveBeenCalledTimes(1)
    })
    it('stops the public proxy when ownership ends', async () => {
        const {group, connector} = await setup()
        group.emit('leave')
        expect(connector.stop).toHaveBeenCalledTimes(1)
    })
})
