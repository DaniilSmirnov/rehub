import apiutil from '../../../util/apiutil.js'
import logger from '../../../util/logger.js'
import timeutil from '../../../util/timeutil.js'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import { GroupChangeMessage,GroupField } from '../../../wire/wire.js'
import { replanGroup } from '../../group-tasks.js'
import AllModel from '../../models/all/index.js'
import DeviceModel from '../../models/device/index.js'
import * as outbox from '../../outbox.js'
import { GroupDocument } from '../../documents.ts'

// What a group write entails besides itself: the schedule of the group, the device documents
// that mirror it, the broadcasts for the apps and releasing devices from users who lost access.
// Group model functions call these inside their transaction, so all of it commits together;
// broadcasts and Ungroups go through the outbox and leave only after the commit.
class GroupChangeHandler {
    log = logger.createLogger('change-handler-groups')

    // The device is taken from whoever controls it, once the transaction commits
    sendReleaseDeviceControl = (serial: string) => outbox.ungroup(serial)

    sendGroupChange = async(group: GroupDocument|null, subscribers: string[] = [], isChangedDates: boolean, isChangedClass: boolean, isAddedUser: boolean, users: string[], isAddedDevice: boolean, devices: string[], action: string) => {
        if (!group) {return}

        // Every group write comes through here: keep the schedule of the group in step
        await replanGroup(group.id)

        const dates = group.dates.map((date ) => ({
            start: date.start.toJSON(),
            stop: date.stop.toJSON()
        }))

        await outbox.broadcast(
            wireutil.pack(GroupChangeMessage, {
                group: GroupField.create({
                    id: group.id,
                    name: group.name,
                    class: group.class,
                    privilege: group.privilege,
                    owner: group.owner,
                    dates: dates,
                    duration: group.duration,
                    repetitions: group.repetitions,
                    devices: group.devices,
                    users: group.users,
                    state: group.state,
                    isActive: group.isActive,
                    moderators: group.moderators,
                }),
                action: action,
                subscribers: subscribers,
                isChangedDates: isChangedDates,
                isChangedClass: isChangedClass,
                isAddedUser: isAddedUser,
                users: users,
                isAddedDevice: isAddedDevice,
                devices: devices,
                timeStamp: timeutil.now('nano')
            })
        )
    }

    sendGroupUsersChange = async(group: GroupDocument|null, users: unknown, devices: unknown, isAdded: unknown, action: string) => {
        if (!group) {return}

        await outbox.broadcast(
            wireutil.envelope(new wire.GroupUserChangeMessage(
                users, isAdded, group.id
                , action === 'GroupDeletedLater'
                , devices
            ))
        )
    }

    doUpdateDeviceOriginGroup = async(group: GroupDocument, serial: string, signature: string) => {
        const result = await AllModel.updateDevicesOriginGroup(serial, group)
        if (result) {
            await outbox.broadcast(
                wireutil.envelope(new wire.DeviceOriginGroupMessage(signature))
            )
        }

        return result
    }

    doUpdateDevicesCurrentGroup = async(group: GroupDocument, devices: string[] = []) => {
        await AllModel.updateDevicesCurrentGroup(devices, group)
    }

    doUpdateDevicesCurrentGroupFromOrigin = async(devices: string[] = []) => {
        await AllModel.updateDevicesCurrentGroupFromOrigin(devices)
    }

    doUpdateDevicesGroupName = async(group: GroupDocument) => {
        for (const serial of group?.devices ?? []) {
            await AllModel.updateDeviceGroupName(serial, group)
        }
    }

    doUpdateDevicesCurrentGroupDates = async(group: GroupDocument) => {
        if (!group) {return}

        for (const serial of group.devices ?? []) {
            // An origin group only moves the devices that sit in it, not those booked out of it
            if (apiutil.isOriginGroup(group.class)) {
                const device = await DeviceModel.loadDeviceBySerial(serial)
                if (device?.group.id !== group.id) {
                    continue
                }
            }
            await this.doUpdateDevicesCurrentGroup(group, [serial])
        }
    }

    treatGroupUsersChange = async(group: GroupDocument|null, users: string[], isActive: boolean|undefined, isAddedUser: boolean) => {
        if (!group) {return}

        if (!isActive) {
            return this.sendGroupUsersChange(group, users, [], isAddedUser, 'GroupUser(s)Updated')
        }
        for (const email of users ?? []) {
            const devices: string[] = []
            for (const serial of group.devices ?? []) {
                const device = await DeviceModel.loadDeviceBySerial(serial)
                if (!device || device.group.id !== group.id) {
                    continue
                }
                // The user is losing control of this device
                if (!isAddedUser && device.owner?.email === email) {
                    await this.sendReleaseDeviceControl(serial)
                }
                devices.push(serial)
            }

            await this.sendGroupUsersChange(group, [email], devices, isAddedUser, 'GroupUser(s)Updated')
        }
    }

    treatGroupDevicesChange = async(oldGroup: GroupDocument, group: GroupDocument|null, devices: string[]|undefined, isAddedDevice: boolean) => {
        if (!group?.isActive || !apiutil.isOriginGroup(group?.class)) {
            return
        }

        if (isAddedDevice) {
            return this.doUpdateDevicesCurrentGroup(group, devices)
        }

        await this.doUpdateDevicesCurrentGroupFromOrigin(devices)
    }

    treatGroupDeletion = async(group: GroupDocument) => {
        if (!apiutil.isOriginGroup(group.class)) {
            return this.sendGroupUsersChange(group, group.users, [], false, 'GroupDeleted')
        }

        await AllModel.updateDevicesCurrentGroupFromOrigin(group.devices)
        return this.sendGroupUsersChange(group, group.users, [], false, 'GroupDeletedLater')
    }
}

export default new GroupChangeHandler()
