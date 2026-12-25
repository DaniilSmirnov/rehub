import _ from 'lodash'
import GroupModel from '../../../db/models/group/index.js'
import type { GroupDocument } from '../../../db/documents.js'
import db from '../../../db/index.js'
import { compactId } from '../../../util/id.js'
import logger from '../../../util/logger.js'
import timeutil from '../../../util/timeutil.js'
import type { AppTransport } from '../../../wire/app-transport.js'
import wire from '../../../wire/index.js'
import type { TransactionManager } from '../../../wire/transmanager.js'
import wireutil from '../../../wire/util.js'
import { UngroupMessage } from '../../../wire/wire.js'

interface WatchedGroup {
    id: string
    origin?: string
    originName?: string
    lifeTime?: {start: Date; stop: Date}
}
interface WatchedDevice {
    serial: string
    channel?: string
    owner?: {email: string} | null
    provider?: {name: string}
    group: WatchedGroup
    [field: string]: unknown
}

export default async function(transport: AppTransport, txmanager: TransactionManager) {
    const log = logger.createLogger('watcher-devices')
    const sendGroupChange = (id: string, group: GroupDocument, device: WatchedDevice) => {
        const window = group.dates[0]
        if (!window) {log.warn('Cannot publish group %s without dates', group.id); return}
        transport.sendBroadcast(wireutil.envelope(new wire.DeviceGroupChangeMessage(
            id, new wire.DeviceGroupMessage(group.id, group.name,
                new wire.DeviceGroupOwnerMessage(group.owner.email, group.owner.name),
                new wire.DeviceGroupLifetimeMessage(window.start.getTime(), window.stop.getTime()),
                group.class, group.repetitions, device.group.originName ?? group.name), device.serial
        )))
    }
    const sendDeviceChange = (current: WatchedDevice, previous: WatchedDevice, action: string) => {
        const published = {..._.omit(_.cloneDeep(current), ['channel', 'owner']),
            group: _.omit(current.group, ['id', 'lifeTime'])}
        transport.sendBroadcast(wireutil.envelope(new wire.DeviceChangeMessage(
            published, action, previous.group?.origin ?? '', timeutil.now('nano')
        )))
    }
    const releaseControl = async(device: WatchedDevice) => {
        if (!device.provider?.name) {log.warn('Cannot release control of %s: no provider', device.serial); return}
        try {
            await txmanager.runTransaction(device.provider.name, device.serial, UngroupMessage, {
                requirements: wireutil.toDeviceRequirements({serial: {value: device.serial, match: 'exact'}})
            }, {timeout: 10000})
        } catch (error) {
            log.warn('Ungroup transaction for %s failed: %s', device.serial, error)
        }
    }
    const client = await db.connect()
    const devices = client.collection<WatchedDevice>('devices')
    const changeStream = devices.watch([
            {
                $project: {
                    'fullDocument.serial': 1,
                    'fullDocument.channel': 1,
                    'fullDocument.owner': 1,
                    'fullDocument.model': 1,
                    'fullDocument.operator': 1,
                    'fullDocument.manufacturer': 1,
                    'fullDocument.group.id': 1,
                    'fullDocument.group.name': 1,
                    'fullDocument.group.origin': 1,
                    'fullDocument.group.originName': 1,
                    'fullDocument.group.lifeTime': 1,
                    'fullDocument.group.owner': 1,
                    'fullDocument.provider.name': 1,
                    'fullDocument.network.type': 1,
                    'fullDocument.network.subtype': 1,
                    'fullDocument.display.height': 1,
                    'fullDocument.display.width': 1,
                    'fullDocument.version': 1,
                    'fullDocument.sdk': 1,
                    'fullDocument.abi': 1,
                    'fullDocument.cpuPlatform': 1,
                    'fullDocument.openGLESVersion': 1,
                    'fullDocument.phone.imei': 1,
                    'fullDocument.marketName': 1,
                    'fullDocumentBeforeChange.serial': 1,
                    'fullDocumentBeforeChange.channel': 1,
                    'fullDocumentBeforeChange.owner': 1,
                    'fullDocumentBeforeChange.model': 1,
                    'fullDocumentBeforeChange.operator': 1,
                    'fullDocumentBeforeChange.manufacturer': 1,
                    'fullDocumentBeforeChange.group.id': 1,
                    'fullDocumentBeforeChange.group.origin': 1,
                    'fullDocumentBeforeChange.group.originName': 1,
                    'fullDocumentBeforeChange.group.lifeTime': 1,
                    'fullDocumentBeforeChange.provider.name': 1,
                    'fullDocumentBeforeChange.network.type': 1,
                    'fullDocumentBeforeChange.network.subtype': 1,
                    'fullDocumentBeforeChange.display.height': 1,
                    'fullDocumentBeforeChange.display.width': 1,
                    'fullDocumentBeforeChange.version': 1,
                    'fullDocumentBeforeChange.sdk': 1,
                    'fullDocumentBeforeChange.abi': 1,
                    'fullDocumentBeforeChange.cpuPlatform': 1,
                    'fullDocumentBeforeChange.openGLESVersion': 1,
                    'fullDocumentBeforeChange.phone.imei': 1,
                    'fullDocumentBeforeChange.marketName': 1,
                    operationType: 1
                }
            }
        ], {fullDocument: 'whenAvailable', fullDocumentBeforeChange: 'whenAvailable'})
    changeStream.on('change', async(change) => {
        try {
            const current = 'fullDocument' in change ? change.fullDocument ?? null : null
            const previous = 'fullDocumentBeforeChange' in change ? change.fullDocumentBeforeChange ?? null : null
            if (change.operationType === 'insert') {
                if (current) {sendDeviceChange(current, current, 'created')}
                return
            }
            if (change.operationType === 'delete') {
                if (!previous?.group) {return}
                sendDeviceChange(previous, previous, 'deleted')
                const group = await GroupModel.getGroup(previous.group.id)
                if (!group) {return}
                if (previous.owner) {await releaseControl(previous)}
                sendGroupChange(group.id, {...group, id: compactId(), name: 'none'}, previous)
                return
            }
            if (change.operationType !== 'update' || !current?.group) {return}
            sendDeviceChange(current, previous ?? current, 'updated')
            // MongoDB's whenAvailable mode may omit the pre-image. A diff cannot
            // be reconstructed from the current snapshot alone.
            if (!previous?.group) {return}
            const group = await GroupModel.getGroup(current.group.id)
            if (!group) {return}
            const changedCurrent = current.group.id !== previous.group.id
            const changedOrigin = current.group.origin !== previous.group.origin
            const changedLifetime = current.group.lifeTime?.start?.getTime() !== previous.group.lifeTime?.start?.getTime()
            if (changedLifetime && !changedCurrent && !changedOrigin) {
                sendGroupChange(previous.group.id, group, current)
                return
            }
            if (changedCurrent) {
                if (current.owner && !group.users.includes(current.owner.email)) {await releaseControl(current)}
                sendGroupChange(previous.group.id, group, current)
            }
            if (changedOrigin) {
                const oldOrigin = previous.group.origin && await GroupModel.getGroup(previous.group.origin)
                if (oldOrigin) {await GroupModel.removeOriginGroupDevice(oldOrigin, current.serial)}
                const newOrigin = current.group.origin && await GroupModel.getGroup(current.group.origin)
                if (newOrigin) {await GroupModel.addOriginGroupDevice(newOrigin, current.serial)}
                if (!changedCurrent) {sendGroupChange(current.group.id, group, current)}
            }
        } catch (error) {log.error('Unable to process device change: %s', error)}
    })
    return changeStream
}
