import {describe, expect, it, vi} from 'vitest'
import yargs from 'yargs'
vi.mock('../../../../lib/units/vnc-device/index.js', () => ({default: vi.fn()}))
const {builder, handler} = await import('../../../../lib/cli/vnc-device/index.js')
const device = (await import('../../../../lib/units/vnc-device/index.js')).default
const required = ['--serial', 'desktop', '--provider', 'lab', '--public-ip', 'hub',
    '--screen-port', '7409', '--storage-url', 'http://hub:7100', '--connect-processor', 'tcp://hub:7160',
    '--secret', 'jwt']
function parse(args: string[] = []) {
    return builder(yargs([...required, ...args]).exitProcess(false)).parseSync()
}

describe('VNC command line', () => {
    it('uses standard VNC port and forwards host, authentication and tuning', () => {
        const defaults = parse()
        expect(defaults.vncPort).toBe(5900)
        // --secret jwt comes with the required options
        const argv = parse(['--vnc-host', '::1', '--vnc-port', '5908', '--vnc-password', 'test',
            '--vnc-max-fps', '25'])
        handler(argv)
        expect(device).toHaveBeenLastCalledWith(expect.objectContaining({
            deviceUrl: '::1', vncPort: 5908, mjpegPort: 5908, devicePassword: 'test',
            secret: 'jwt', vncMaxFps: 25, vncConnectTimeout: 10000
        }))
    })
    it.each([['--vnc-port', '0'], ['--vnc-port', '65536'], ['--screen-port', '1.2'],
        ['--screen-jpeg-quality', '101'], ['--vnc-max-fps', '0'], ['--vnc-connect-timeout', '-1']])(
        'rejects invalid %s=%s', (flag, value) => expect(() => parse([flag, value])).toThrow())
})
