import {describe, expect, it} from 'vitest'
import {describeSocketEvent} from '../../../../lib/units/websocket/support/audit.js'

describe('describeSocketEvent', () => {
    it('logs device commands with the serial and the useful part of the payload', () => {
        expect(describeSocketEvent('shell.command', ['s1', 'tx1', {command: 'pm list packages', timeout: 10}]))
            .toEqual({action: 'shell.command', deviceSerial: 's1', details: {command: 'pm list packages'}})
        expect(describeSocketEvent('device.reboot', ['s1', 'tx1']))
            .toEqual({action: 'device.reboot', deviceSerial: 's1', details: undefined})
        expect(describeSocketEvent('device.install', ['s1', 'tx1', {href: '/s/apk/x', manifest: {package: 'com.x'}, jwt: 'j'}]))
            .toEqual({action: 'device.install', deviceSerial: 's1', details: {href: '/s/apk/x', package: 'com.x'}})
    })

    it('logs account events', () => {
        expect(describeSocketEvent('user.keys.accessToken.generate', [{title: 'ci', lifetime: 1}]))
            .toEqual({action: 'user.keys.accessToken.generate', details: {title: 'ci', lifetime: 1, scope: undefined}})
    })

    it('skips input and read-only events, and commands without a serial', () => {
        expect(describeSocketEvent('input.touchDown', ['s1', {}])).toBeNull()
        expect(describeSocketEvent('wifi.get', ['s1', 'tx1'])).toBeNull()
        expect(describeSocketEvent('shell.command', [undefined, 'tx1', {command: 'ls'}])).toBeNull()
        expect(describeSocketEvent('toString', [])).toBeNull()
    })
})
