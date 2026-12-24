import type {
BatteryEvent,
CapabilitiesMessage,
ConnectivityEvent,
DeviceBrowserMessage,
DeviceDisplayMessage,
DeviceIdentityMessage,
DeviceStatus,
GetServicesAvailabilityMessage,
OwnerMessage,
PhoneStateEvent
} from './wire.js';

/** Public snapshot shared by worker and websocket; lease credentials are deliberately separate. */
export interface SilentDeviceState extends Partial<Omit<DeviceIdentityMessage, 'display'>> {
    serial: string
    provider: {name: string; channel?: string}
    silent: true
    /* The UI hides its site header on the control page, e.g. to be embedded in an iframe */
    hideHeader: boolean
    instanceId: string
    present: boolean
    ready: boolean
    status: DeviceStatus
    channel?: string
    owner: OwnerMessage | null
    using: boolean
    usage: string | null
    remoteConnect: boolean
    remoteConnectUrl: string | null
    reverseForwards: unknown[]
    likelyLeaveReason?: string | null
    display?: Partial<DeviceDisplayMessage>
    battery?: Omit<BatteryEvent, 'serial'>
    capabilities?: Omit<CapabilitiesMessage, 'serial'>
    browser?: Omit<DeviceBrowserMessage, 'serial'>
    network?: Partial<Omit<ConnectivityEvent & PhoneStateEvent, 'serial'>>
    service?: Partial<Omit<GetServicesAvailabilityMessage, 'serial'>> & {hasAPNS?: boolean}
    airplaneMode?: boolean
}

import type {MessageType} from '@protobuf-ts/runtime'
import {isRecord} from '../util/validation.js'
import * as wire from './wire.js'

function isPartialMessage<T extends object>(value: unknown, type: MessageType<T>): value is Partial<T> {
    return isRecord(value) && type.isAssignable({...type.create(), ...value})
}
function isDeviceField<T extends {serial: string}>(value: unknown, type: MessageType<T>): value is Omit<T, 'serial'> {
    return isRecord(value) && type.isAssignable({...value, serial: ''})
}

export function parseSilentDeviceState(value: unknown): SilentDeviceState {
    const invalid = () => new TypeError('Invalid silent device state')
    if (!isRecord(value) || typeof value.serial !== 'string' || typeof value.instanceId !== 'string' ||
        !isRecord(value.provider) || typeof value.provider.name !== 'string' ||
        (value.provider.channel !== undefined && typeof value.provider.channel !== 'string') ||
        value.silent !== true || typeof value.hideHeader !== 'boolean' || typeof value.present !== 'boolean' ||
        typeof value.ready !== 'boolean' || typeof value.status !== 'number' || !Object.hasOwn(wire.DeviceStatus, value.status) ||
        (value.owner !== null && !wire.OwnerMessage.isAssignable(value.owner)) ||
        typeof value.using !== 'boolean' || (value.usage !== null && typeof value.usage !== 'string') ||
        typeof value.remoteConnect !== 'boolean' || (value.remoteConnectUrl !== null && typeof value.remoteConnectUrl !== 'string') ||
        !Array.isArray(value.reverseForwards)) {throw invalid()}
    const result: SilentDeviceState = {
        serial: value.serial, instanceId: value.instanceId, provider: {name: value.provider.name, channel: value.provider.channel},
        silent: true, hideHeader: value.hideHeader, present: value.present, ready: value.ready, status: value.status,
        owner: value.owner, using: value.using, usage: value.usage, remoteConnect: value.remoteConnect,
        remoteConnectUrl: value.remoteConnectUrl, reverseForwards: value.reverseForwards
    }
    for (const key of ['channel', 'platform', 'manufacturer', 'operator', 'model', 'version', 'abi', 'sdk',
        'product', 'cpuPlatform', 'openGLESVersion', 'marketName', 'macAddress', 'ram']) {
        if (value[key] === undefined) {continue}
        if (typeof value[key] !== 'string') {throw invalid()}
        Reflect.set(result, key, value[key])
    }
    if (value.likelyLeaveReason !== undefined) {
        if (value.likelyLeaveReason !== null && typeof value.likelyLeaveReason !== 'string') {throw invalid()}
        result.likelyLeaveReason = value.likelyLeaveReason
    }
    if (value.airplaneMode !== undefined) {
        if (typeof value.airplaneMode !== 'boolean') {throw invalid()}
        result.airplaneMode = value.airplaneMode
    }
    if (value.display !== undefined) {
        if (!isPartialMessage(value.display, wire.DeviceDisplayMessage)) {throw invalid()}
        result.display = value.display
    }
    if (value.phone !== undefined) {
        if (!wire.DevicePhoneMessage.isAssignable(value.phone)) {throw invalid()}
        result.phone = value.phone
    }
    if (value.battery !== undefined) {
        if (!isDeviceField(value.battery, wire.BatteryEvent)) {throw invalid()}
        result.battery = value.battery
    }
    if (value.capabilities !== undefined) {
        if (!isDeviceField(value.capabilities, wire.CapabilitiesMessage)) {throw invalid()}
        result.capabilities = value.capabilities
    }
    if (value.browser !== undefined) {
        if (!isDeviceField(value.browser, wire.DeviceBrowserMessage)) {throw invalid()}
        result.browser = value.browser
    }
    if (value.network !== undefined) {
        if (!isPartialMessage(value.network, wire.ConnectivityEvent) || !isPartialMessage(value.network, wire.PhoneStateEvent)) {throw invalid()}
        result.network = value.network
    }
    if (value.service !== undefined) {
        if (!isPartialMessage(value.service, wire.GetServicesAvailabilityMessage) ||
            ('hasAPNS' in value.service && typeof value.service.hasAPNS !== 'boolean')) {throw invalid()}
        result.service = value.service
    }
    return result
}
