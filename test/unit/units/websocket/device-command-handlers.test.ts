import {EventEmitter} from 'node:events'
import {beforeEach, describe, expect, it, vi} from 'vitest'
import {type DeviceCommands, registerDeviceCommands} from '../../../../lib/units/websocket/support/device-command-handlers.js'
class Socket extends EventEmitter {
    sent: unknown[][] = []
    emit(event: string, ...args: unknown[]) {this.sent.push([event, ...args]); return true}
    async receive(event: string, ...args: unknown[]) {await Promise.all(this.listeners(event).map(fn => Reflect.apply(fn, this, args)))}
}
let socket: Socket
const createCommands = () => ({send: vi.fn<DeviceCommands['send']>(async () => {}), run: vi.fn<DeviceCommands['run']>(async () => {}), acquire: vi.fn<DeviceCommands['acquire']>(async () => {}), release: vi.fn<DeviceCommands['release']>(async () => {})})
let commands: ReturnType<typeof createCommands>
beforeEach(() => {
    socket = new Socket()
    commands = createCommands()
    registerDeviceCommands(socket, commands, 'jwt')
})
describe('shared device command methods', () => {
    it.each([
        ['shell.command', {command: 'id', timeout: 500}, 'ShellCommandMessage', {command: 'id', timeout: 500}],
        ['clipboard.paste', {text: 'hello'}, 'PasteMessage', {text: 'hello'}],
        ['clipboard.copy', undefined, 'CopyMessage', {}],
        ['device.reboot', undefined, 'RebootMessage', {}],
        ['device.uninstall', {packageName: 'example'}, 'UninstallMessage', {packageName: 'example'}],
        ['device.uninstallIos', {packageName: 'example'}, 'UninstallIosMessage', {packageName: 'example'}],
        ['device.launchApp', {pkg: 'example'}, 'LaunchDeviceApp', {pkg: 'example'}],
        ['wifi.set', {enabled: true}, 'WifiSetEnabledMessage', {enabled: true}],
        ['bluetooth.get', undefined, 'BluetoothGetStatusMessage', {}],
        ['browser.open', {url: 'https://example.com', browser: 'chrome'}, 'BrowserOpenMessage', {url: 'https://example.com', browser: 'chrome'}],
        ['fs.list', {dir: '/sdcard'}, 'FileSystemListMessage', {dir: '/sdcard'}],
        ['fs.retrieveIos', {file: '/tmp/file'}, 'FileSystemGetMessage', {file: '/tmp/file', jwt: 'jwt'}],
        ['screen.capture', undefined, 'ScreenCaptureMessage', {jwt: 'jwt'}],
        ['screen.captureIos', undefined, 'ScreenCaptureMessage', {jwt: 'jwt'}],
        ['device.install', {href: '/s/blob/apk', launch: true, manifest: {name: 'app'}}, 'InstallMessage', {href: '/s/blob/apk', launch: true, jwt: 'jwt', installFlags: ['-r']}],
    ])('routes %s with the correct message and credentials', async (event, data, type, body) => {
        await socket.receive(String(event), 's1', 'rc', data)
        expect(commands.run).toHaveBeenCalledTimes(1)
        const [serial, rc, messageType, message] = commands.run.mock.calls[0]
        expect([serial, rc, messageType.typeName]).toEqual(['s1', 'rc', type])
        expect(message).toMatchObject(body)
    })
    it.each(['shell.command', 'device.install', 'wifi.set', 'fs.list'])('rejects missing data for %s without executing a command', async (event) => {
        await socket.receive(event, 's1', 'rc')
        expect(commands.run).not.toHaveBeenCalled()
        expect(socket.sent.at(-1)).toEqual(['tx.done', 'rc', {source: 's1', success: false, data: 'invalid_arguments'}])
    })
    it('ignores malformed input without throwing or sending it to the device', async () => {
        await socket.receive('input.touchDown', 's1', null)
        await socket.receive('input.type', null, {text: 'hello'})
        expect(commands.send).not.toHaveBeenCalled()
    })
    it('turns an adapter rejection into a transaction error', async () => {
        commands.run.mockRejectedValue(new Error('offline'))
        await socket.receive('device.reboot', 's1', 'rc')
        expect(socket.sent.at(-1)?.[2]).toMatchObject({success: false, data: 'fail'})
    })
    it('routes group acquisition and release through the namespace policy', async () => {
        await socket.receive('group.invite', 's1', 'a', {requirements: {}})
        await socket.receive('group.kick', 's1', 'b', {requirements: {}})
        expect(commands.acquire).toHaveBeenCalledWith('s1', 'a', {requirements: {}})
        expect(commands.release).toHaveBeenCalledWith('s1', 'b', {requirements: {}})
    })
    it.each([
        ['wifi.set', {enabled: 'true'}],
        ['shell.command', {command: 123}],
        ['browser.open', {url: 'https://example.test', browser: false}],
        ['device.install', {href: 42}],
        ['group.invite', {requirements: {serial: {match: 'unknown', value: 's1'}}}],
        ['group.invite', {timeout: Infinity}],
    ])('rejects invalid fields for %s before calling an adapter', async (event, data) => {
        await socket.receive(event, 's1', 'rc', data)
        expect(commands.run).not.toHaveBeenCalled()
        expect(commands.acquire).not.toHaveBeenCalled()
        expect(socket.sent.at(-1)).toEqual(['tx.done', 'rc', {source: 's1', success: false, data: 'invalid_arguments'}])
    })
    it('keeps omitted group data and shell timeouts compatible with existing clients', async () => {
        await socket.receive('group.invite', 's1', 'a')
        await socket.receive('shell.command', 's1', 'b', {command: 'id'})
        expect(commands.acquire).toHaveBeenCalledWith('s1', 'a', {requirements: {}})
        expect(commands.run.mock.calls[0][3]).toEqual({command: 'id', timeout: 0})
    })
    it('drops input with malformed field types', async () => {
        await socket.receive('input.type', 's1', {text: 123})
        await socket.receive('input.touchDown', 's1', {seq: 1, contact: 0, x: '0', y: 0})
        expect(commands.send).not.toHaveBeenCalled()
    })

})
