import {describe, expect, it} from 'vitest'
import {allowsWebSocket, isOperationAllowed, scopeOf} from '../../../lib/util/token-scope.js'

const op = (method: string, path: string, ...tags: string[]) => ({method, path, tags})

describe('token scopes', () => {
    it('treats a token without a scope claim as full', () => {
        expect(scopeOf({})).toBe('full')
        expect(scopeOf({scope: 'bogus'})).toBe('full')
        expect(scopeOf({scope: 'read'})).toBe('read')
    })

    it('lets full tokens do anything', () => {
        expect(isOperationAllowed('full', op('DELETE', '/users/a@b', 'admin'))).toBe(true)
        expect(isOperationAllowed('full', op('GET', '/user/fullAccessTokens', 'user'))).toBe(true)
    })

    it('limits read tokens to GET and keeps them away from tokens', () => {
        expect(isOperationAllowed('read', op('GET', '/devices', 'devices'))).toBe(true)
        expect(isOperationAllowed('read', op('GET', '/groups', 'groups'))).toBe(true)
        expect(isOperationAllowed('read', op('POST', '/user/devices', 'user'))).toBe(false)
        expect(isOperationAllowed('read', op('GET', '/user/fullAccessTokens', 'user'))).toBe(false)
        expect(isOperationAllowed('read', op('GET', '/user/accessTokens/1', 'user'))).toBe(false)
    })

    it('lets devices tokens use devices and autotests only', () => {
        expect(isOperationAllowed('devices', op('GET', '/autotests', 'autotests'))).toBe(true)
        expect(isOperationAllowed('devices', op('POST', '/user/devices', 'user'))).toBe(true)
        expect(isOperationAllowed('devices', op('DELETE', '/user/devices/s1', 'user'))).toBe(true)
        expect(isOperationAllowed('devices', op('GET', '/devices/s1/owner', 'user'))).toBe(true)
        expect(isOperationAllowed('devices', op('GET', '/user', 'user'))).toBe(true)
        expect(isOperationAllowed('devices', op('POST', '/user/adbPublicKeys', 'user'))).toBe(false)
        expect(isOperationAllowed('devices', op('PUT', '/devices/s1', 'admin'))).toBe(false)
        expect(isOperationAllowed('devices', op('POST', '/groups', 'groups'))).toBe(false)
        expect(isOperationAllowed('devices', op('POST', '/user/accessTokens', 'user'))).toBe(false)
    })

    // Express answered /user/FullAccessTokens too, which the scope check did not see as a token path
    it('treats token paths in any letter case as token paths', () => {
        expect(isOperationAllowed('read', op('GET', '/user/FULLACCESSTOKENS', 'user'))).toBe(false)
        expect(isOperationAllowed('read', op('GET', '/User/FullAccessTokens', 'user'))).toBe(false)
        expect(isOperationAllowed('read', op('GET', '/user/accesstokens/1', 'user'))).toBe(false)
        expect(isOperationAllowed('devices', op('POST', '/user/AccessTokens', 'user'))).toBe(false)
    })

    it('lets devices tokens reach the storage units, which the device uses to install and upload', () => {
        expect(isOperationAllowed('devices', op('GET', '/s/apk/id/app.apk', 'not-swagger'))).toBe(true)
        expect(isOperationAllowed('devices', op('POST', '/s/upload/image', 'not-swagger'))).toBe(true)
        expect(isOperationAllowed('devices', op('GET', '/s/blob/id/file', 'not-swagger'))).toBe(true)
        // Only outside the API: an API operation of that path would carry its own tags
        expect(isOperationAllowed('devices', op('GET', '/s/blob/id/file', 'user'))).toBe(false)
        expect(isOperationAllowed('read', op('POST', '/s/upload/image', 'not-swagger'))).toBe(false)
    })

    it('keeps read tokens off the WebSocket', () => {
        expect(allowsWebSocket('read')).toBe(false)
        expect(allowsWebSocket('devices')).toBe(true)
    })
})

describe('userForScope', async() => {
    const {userForScope} = await import('../../../lib/util/token-scope.js')
    it('drops admin rights for devices tokens only', () => {
        expect(userForScope({privilege: 'admin'}, 'devices')).toEqual({privilege: 'user'})
        expect(userForScope({privilege: 'admin'}, 'read')).toEqual({privilege: 'admin'})
        expect(userForScope({privilege: 'admin'}, 'full')).toEqual({privilege: 'admin'})
    })
})
