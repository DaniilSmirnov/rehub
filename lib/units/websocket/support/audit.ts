/**
 * Which websocket events go to the audit log, and what of their payload is kept.
 *
 * Device commands arrive as (serial, responseChannel, data); account events as (data).
 * Events are logged when they are received, so an entry means "requested": a
 * command that the device or the ownership check refuses is still listed.
 */
import type {AuditInput} from '../../../db/audit.js'
import {isRecord} from '../../../util/validation.js'

type Payload = Record<string, unknown>
type Describe = (data: Payload) => Record<string, unknown> | undefined

// A field of a nested object of the payload, such as manifest.package
const nested = (value: unknown, key: string): unknown => isRecord(value) ? value[key] : undefined
const payload = (value: unknown): Payload => isRecord(value) ? value : {}

const none: Describe = () => undefined

/** Commands that change a device or reach its data. */
const DEVICE_COMMANDS: Record<string, Describe> = {
    'shell.command': (data) => ({command: data.command}),
    'device.reboot': none,
    'device.rebootIos': none,
    'device.install': (data) => ({href: data.href, package: nested(data.manifest, 'package')}),
    'device.installIos': (data) => ({href: data.href, package: nested(data.manifest, 'bundleId') ?? nested(data.manifest, 'package')}),
    'device.uninstall': (data) => ({packageName: data.packageName}),
    'device.uninstallIos': (data) => ({packageName: data.packageName}),
    'connect.start': none,
    'connect.startIos': none,
    'connect.stop': none,
    'browser.clear': none,
    'fs.retrieve': (data) => ({file: data.file}),
    'fs.retrieveIos': (data) => ({file: data.file}),
    'airplane.set': (data) => ({enabled: data.enabled}),
    'wifi.set': (data) => ({enabled: data.enabled}),
    'bluetooth.set': (data) => ({enabled: data.enabled}),
    'bluetooth.cleanBonds': none,
}

/** Account and admin events, with a single data argument. */
const USER_EVENTS: Record<string, Describe> = {
    'user.keys.accessToken.generate': (data) => ({title: data.title, lifetime: data.lifetime, scope: data.scope}),
    'user.keys.accessToken.remove': (data) => ({title: data.title, email: data.email}),
    'user.keys.adb.add': (data) => ({title: data.title}),
    'user.keys.adb.accept': (data) => ({title: data.title, fingerprint: data.fingerprint}),
    'user.keys.adb.remove': (data) => ({fingerprint: data.fingerprint}),
    'shell.settings.execute': (data) => ({command: data.command}),
}

export type SocketAudit = Pick<AuditInput, 'action' | 'deviceSerial' | 'details'>

export function describeSocketEvent(event: string, args: unknown[]): SocketAudit | null {
    if (Object.hasOwn(DEVICE_COMMANDS, event)) {
        const [serial, , data] = args
        if (typeof serial !== 'string' || !serial) {
            return null
        }
        return {action: event, deviceSerial: serial, details: DEVICE_COMMANDS[event](payload(data))}
    }
    if (Object.hasOwn(USER_EVENTS, event)) {
        return {action: event, details: USER_EVENTS[event](payload(args[0]))}
    }
    return null
}
