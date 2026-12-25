import type {SilentDeviceState} from '../../lib/wire/silent-device-state.js'
import {DeviceStatus} from '../../lib/wire/wire.js'

export function silentDevice(overrides: Partial<SilentDeviceState> = {}): SilentDeviceState {
    return {
        serial: 'same', provider: {name: 'p'}, silent: true, hideHeader: false,
        instanceId: 'instance', present: true, ready: true, status: DeviceStatus.ONLINE,
        owner: null, using: false, usage: null, remoteConnect: false, remoteConnectUrl: null,
        reverseForwards: [], ...overrides
    }
}
