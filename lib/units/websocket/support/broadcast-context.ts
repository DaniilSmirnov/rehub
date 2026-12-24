import {isRecord, isStringArray} from '../../../util/validation.js'

export function broadcastContext(message: unknown) {
    const value = isRecord(message) ? message : {}
    const device = isRecord(value.device) ? value.device : {}
    const group = isRecord(value.group) ? value.group : {}
    let serial: string | undefined
    if (typeof value.serial === 'string') {serial = value.serial}
    else if (typeof device.serial === 'string') {serial = device.serial}
    return {
        serial,
        id: typeof value.id === 'string' ? value.id : undefined,
        groupId: typeof group.id === 'string' ? group.id : undefined,
        users: isStringArray(value.users) ? value.users : [],
        devices: isStringArray(value.devices) ? value.devices : [],
        isAdded: value.isAdded === true,
        currentGroup: typeof value.currentGroup === 'string' ? value.currentGroup : undefined
    }
}
