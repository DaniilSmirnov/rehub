import { compactId } from '../../../util/id.js'
import type { CreateGroupInput,GroupDocument } from '../../documents.js'
/* *
 * Copyright 2025 contains code contributed by V Kontakte LLC - Licensed under the Apache license 2.0
 * */


import _ from 'lodash'
import * as apiutil from '../../../util/apiutil.js'
import logger from '../../../util/logger.js'
import {background} from '../../../util/background.js'
import GroupChangeHandler from '../../handlers/group/index.js'
import UserChangeHandler from '../../handlers/user/index.js'
import db from '../../index.js'
import AllModel from '../all/index.js'
import UserModel from '../user/index.js'

import * as _mongo from 'mongodb'

const log = logger.createLogger('dbapi:group')

/** @returns {Promise<Array<_mongo.WithId<_mongo.Document>> | null>} */
export const getReadyGroupsOrderByIndex = async(index: string | [string, _mongo.SortDirection]) => {
    return db.groups.find({
        state: {
            $ne: apiutil.PENDING
        }
    }, {sort: typeof index === 'string' ? {[index]: 1} : [index]}).toArray()
}

/** @returns {Promise<Array<_mongo.WithId<_mongo.Document>> | null>} */
export const getGroupsByIndex = async(value: unknown, index: string) => {
    return db.groups.find({[index]: value}).toArray()
}


/** @returns {Promise<_mongo.WithId<_mongo.Document> | null>} */
export const getGroupByIndex = async(value: string, index: string) => {
    const groups = await getGroupsByIndex(value, index)
    return (groups || [])[0] || null
}

/** @returns {Promise<Array<_mongo.WithId<_mongo.Document>> | null>} */
export const getGroupsByUser = async(email: string) => {
    return db.groups.find({users: {$in: [email]}}).toArray()
}

/** @returns {Promise<_mongo.WithId<_mongo.Document> | null>} */
export const getGroup = async(id: string|undefined) => {
    return db.groups.findOne({id: id})
}

/** @returns {Promise<Array<_mongo.WithId<_mongo.Document>> | null>} */
export const getGroups = async(filter?: _mongo.Filter<GroupDocument>) => {
    return db.groups.find(filter ?? {}).toArray()
}

export const addGroupUser = async(id: string|undefined, email: string) => {
    try {
        const [group, user] = await Promise.all([
            db.groups.findOneAndUpdate(
                {
                    id: id
                },
                {
                    $addToSet: {
                        users: email
                    }
                },
                {returnDocument: 'before'}
            ),
            db.users.findOneAndUpdate(
                {
                    email: email
                },
                {
                    $addToSet: {
                        'groups.subscribed': id
                    }
                }
            )
        ])

        if (group?.id) {
            GroupChangeHandler.sendGroupChange(group, group.users.concat([email]), false, false, true, [email], false, [], 'updated')
            background(log, 'treatGroupUsersChange', GroupChangeHandler.treatGroupUsersChange(group, [email], group.isActive, true))
        }

        let userModifided = false
        if (user) {
            const newUser = await UserModel.loadUser(email)
            userModifided = UserChangeHandler.updateUserHandler(user, newUser)
        }
        return group && !userModifided ? 'unchanged ' + email : 'added ' + email
    }
    catch (err: unknown) {
        if (err instanceof TypeError) {
            log.error('User with email ' + email + " doesn't exist")
            return 'User with email ' + email + " doesn't exist"
        }

        return 'unchanged ' + email
    }
}

export const addAdminsToGroup = async(id: string) => {
    const admins = await UserModel.getAdmins()
    const group = await db.groups.findOne({id: id})

    const adminsEmails = Array.from(

        admins.reduce((set, a) => !group?.users?.includes(a.email) ? set.add(a.email) : set, new Set<string>())
    )

    const newUsers = (group?.users || []).concat(adminsEmails)

    // $addToSet, not read-modify-write: concurrent group changes must not drop a subscription
    await Promise.all(adminsEmails.map(async email => {
        const oldUser = await UserModel.loadUser(email)
        const newUser = await db.users.findOneAndUpdate(
            {email},
            {$addToSet: {'groups.subscribed': id}},
            {returnDocument: 'after'}
        )
        UserChangeHandler.updateUserHandler(oldUser, newUser)
    }))


    const stats = await db.groups.updateOne(
        {
            id: id
        },
        {
            $set: {
                users: newUsers
            }
        }
    )

    GroupChangeHandler.sendGroupChange(group, newUsers, false, false, true, adminsEmails, false, [], 'updated')
    background(log, 'treatGroupUsersChange', GroupChangeHandler.treatGroupUsersChange(group, newUsers, group?.isActive, true))

    return stats
}

export const removeGroupUser = async(id: string, email: string) => {

    const groupBeforeUpdate = await db.groups.findOne({id: id})

    if (!groupBeforeUpdate) {
        log.error('Group with id ' + id + " doesn't exist")
        return 'Group with id ' + id + " doesn't exist"
    }

    if (groupBeforeUpdate.owner?.email === email) {
        log.error("Can't remove owner of group.")
        return "Can't remove owner of group."
    }

    const [group, user] = await Promise.all([
        db.groups.findOneAndUpdate(
            {id: id}
            , {
                $pull: {
                    users: email,
                    moderators: email
                }
            }
            , {returnDocument: 'after'}
        ),
        db.users.findOneAndUpdate(
            {email: email}
            , {
                $pull: {'groups.subscribed': id}
            }
        )
    ])

    GroupChangeHandler.sendGroupChange(group, group?.users, false, false, false, [email], false, [], 'updated')
    background(log, 'treatGroupUsersChange', GroupChangeHandler.treatGroupUsersChange(group, [email], group?.isActive, false))

    if (user) {
        const newUser = await UserModel.loadUser(email)
        UserChangeHandler.updateUserHandler(user, newUser)
    }

    return 'deleted'
}

/** @returns {Promise<_mongo.WithId<_mongo.Document> | null>} */
export const addOriginGroupDevice = async(group: GroupDocument, serial: string) => {
    const newGroup = await db.groups.findOneAndUpdate(
        {id: group.id}
        , {$addToSet: {devices: serial}}
        , {returnDocument: 'after'}
    )

    if (!newGroup) {throw new Error('Group disappeared during update')}
    GroupChangeHandler.sendGroupChange(newGroup, newGroup?.users, false, false, false, [], true, [serial], 'updated')
    background(log, 'treatGroupDevicesChange', GroupChangeHandler.treatGroupDevicesChange(group, newGroup, [serial], true))

    return newGroup
}

/** @returns {Promise<_mongo.WithId<_mongo.Document> | null>} */
export const removeOriginGroupDevice = async(group: GroupDocument, serial: string) => {
    const newGroup = await db.groups.findOneAndUpdate(
        {id: group.id}
        , [
            {
                $set: {devices: {$setDifference: ['$devices', [serial]]}}
            }
        ]
        , {returnDocument: 'after'}
    )

    if (!newGroup) {throw new Error('Group disappeared during update')}
    GroupChangeHandler.sendGroupChange(newGroup, newGroup?.users, false, false, false, [], false, [serial], 'updated')
    background(log, 'treatGroupDevicesChange', GroupChangeHandler.treatGroupDevicesChange(group, newGroup, [serial], false))

    return newGroup
}

export const checkDatesOverlaps = <T extends Pick<GroupDocument, 'dates'>>(group: Pick<GroupDocument, 'dates'>, groups: readonly T[]) => {
    const targetDates = group.dates

    for (let i = 0; i < groups.length; i++) {
        const currentDates = groups[i].dates

        for (let j = 0; j < targetDates.length; j++) {
            const {start: tStart, stop: tStop} = targetDates[j]

            for (let k = 0; k < currentDates.length; k++) {
                const {start: cStart, stop: cStop} = currentDates[k]

                if (tStart.getTime() < cStop.getTime() &&
                    cStart.getTime() < tStop.getTime()) {
                    return groups[i]
                }
            }
        }
    }

    return false
}

/** @returns {Promise<_mongo.WithId<_mongo.Document> | null>} */
export const addGroupDevices = async(group: GroupDocument, serials: string[]) => {
    if (!serials?.length) {
        return group
    }

    const duration = apiutil.computeDuration(group, serials.length)
    const stats = await UserModel.updateUserGroupDuration(group.owner.email, group.duration, duration)
    if (!stats.modifiedCount) {
        throw 'quota is reached'
    }

    const groups = await db.groups.find({
        class: {
            $nin: [apiutil.BOOKABLE, apiutil.STANDARD]
        },
        devices: {
            $in: serials
        }
    }).toArray()


    if (checkDatesOverlaps(group, groups)) {
        throw 'dates overlap'
    }

    const newDevices = _.union<string>(group.devices, serials)

    const newGroup = await db.groups.findOneAndUpdate(
        {id: group.id}
        , {
            $set: {
                duration: duration,
                devices: newDevices
            }
        }
        , {returnDocument: 'after'}
    )

    if (!newGroup) {throw new Error('Group disappeared during update')}
    GroupChangeHandler.sendGroupChange(newGroup, newGroup?.users, false, false, false, [], true, _.xor(newDevices, group.devices), 'updated')
    background(log, 'treatGroupDevicesChange', GroupChangeHandler.treatGroupDevicesChange(group, newGroup, serials, true))

    return newGroup
}

/** @returns {Promise<_mongo.WithId<_mongo.Document> | null>} */
export const removeGroupDevices = async(group: GroupDocument, serials: string[]) => {
    const duration = apiutil.computeDuration(group, -serials.length)
    await UserModel.updateUserGroupDuration(group.owner.email, group.duration, duration)

    const newGroup = await db.groups.findOneAndUpdate(
        {id: group.id}
        , {
            $set: {
                duration: duration,
                devices: _.difference(group.devices, serials)
            }
        }
        , {returnDocument: 'after'}
    )

    if (!newGroup) {throw new Error('Group disappeared during update')}
    GroupChangeHandler.sendGroupChange(newGroup, newGroup?.users, false, false, false, [], false, serials, 'updated')
    background(log, 'treatGroupDevicesChange', GroupChangeHandler.treatGroupDevicesChange(group, newGroup, serials, false))

    return newGroup
}

/** @returns {Promise<_mongo.WithId<_mongo.Document> | null>} */
export const getRootGroup = async() => {
    const group = await getGroupByIndex(apiutil.ROOT, 'privilege')
    if (!group) {
        throw new Error('Root group not found')
    }
    return group
}

/** @returns {Promise<_mongo.WithId<_mongo.Document> | null>} */
export const getUserGroup = async(email: string, id: string) => {
    const groups = await db.groups.find({
        $or: [
            {users: {$in: [email]}},
            {moderators: {$in: [email]}},
            {'owner.email': email}
        ],
        id: id
    }).toArray()

    return (groups || [])[0] || null
}

/** @returns {Promise<Array<_mongo.WithId<_mongo.Document>> | null>} */
export const getUserGroups = async(email: string) => {
    const pipeline: import('mongodb').Filter<import('../../documents.js').GroupDocument> = {users: {$in: [email]}}

    const admins = await UserModel.getAdmins()
    const adminEmails = admins.map(admin => admin.email)

    if (!adminEmails.includes(email)) {
        pipeline.name = {$ne: 'Common'}
    }

    return await db.groups.find(pipeline).toArray()
}

/** @returns {Promise<Array<_mongo.WithId<_mongo.Document>> | null>} */
export const getOnlyUserGroups = async(email: string) => {
    return db.groups.find({
        users: {$in: [email]},
        'owner.email': {$ne: email}
    }).toArray()
}

/** @returns {Promise<Array<_mongo.WithId<_mongo.Document>> | null>} */
export const getTransientGroups = async() => {
    return db.groups.find({
        class: {
            $nin: [apiutil.BOOKABLE, apiutil.STANDARD]
        }
    }).toArray()
}

/** @returns {Promise<Array<_mongo.WithId<_mongo.Document>> | null>} */
export const getDeviceTransientGroups = async(serial: string) => {
    return db.groups.find({
        devices: serial,
        class: {$nin: [apiutil.BOOKABLE, apiutil.STANDARD]}
    }
    ).toArray()
}

/** @returns {Promise<boolean>} */
export const isRemoveGroupUserAllowed = async(email: string, targetGroup: GroupDocument): Promise<boolean> => {
    if (targetGroup.class !== apiutil.BOOKABLE) {
        return true
    }

    const groups = await db.groups.aggregate([
        {
            $match: {
                'owner.email': email,
                class: {$nin: [apiutil.BOOKABLE, apiutil.STANDARD]},
                $expr: {
                    $gt: [
                        {$size: {$setIntersection: ['$devices', targetGroup.devices]}},
                        0
                    ]
                }
            }
        }
    ]).toArray()

    return groups?.length === 0
}

/** @returns {Promise<boolean>} */
export const isUpdateDeviceOriginGroupAllowed = async(serial: string, targetGroup: GroupDocument): Promise<boolean> => {
    const groups = await getDeviceTransientGroups(serial)
    if (!groups?.length) {
        return true
    }

    if (targetGroup.class === apiutil.STANDARD) {
        return false
    }

    return !groups?.some(group => targetGroup.users.includes(group.owner.email))
}

/** @returns {Promise<Array<_mongo.WithId<_mongo.Document>> | null>} */
export const getDeviceGroups = async(serial: string) => {
    return db.groups.find({
        devices: {$in: [serial]}
    }
    ).toArray()
}

/** @returns {Promise<_mongo.WithId<_mongo.Document> | false>} */
export const getGroupAsOwnerOrAdmin = async(email: string, id: string): Promise<_mongo.WithId<_mongo.Document> | false> => {
    const group = await getGroup(id)
    if (!group) {
        return false
    }

    if (email === group.owner.email) {
        return group
    }

    const user = await UserModel.loadUser(email)
    if (user && user.privilege === apiutil.ADMIN) {
        return group
    }

    return false
}

export const getOwnerGroups = async(email: string) => {
    const group = await getRootGroup()
    if (email === group?.owner?.email) {
        return getGroups()
    }
    return getGroupsByIndex(email, 'owner.email')
}

/** @returns {Promise<_mongo.WithId<_mongo.Document> | null>} */
export const createGroup = async(data: CreateGroupInput) => {
    const id = compactId()
    await db.groups.insertOne(Object.assign(data, {
        id: id,
        users: _.union(data.users, [data.owner.email]),
        devices: [],
        moderators: data.moderators || [],
        createdAt: AllModel.getNow(),
        lock: {
            user: false,
            admin: false
        },
        ticket: null,
        runUrl: data.runUrl
    }))

    const newGroup = await getGroup(id)
    if (!newGroup) {throw new Error(`Created group ${id} is missing`)}

    if (!newGroup) {throw new Error('Group disappeared during update')}
    GroupChangeHandler.sendGroupChange(newGroup, newGroup?.users, false, false, false, [], false, [], 'created')
    GroupChangeHandler.sendGroupUsersChange(newGroup, newGroup?.users, [], true, 'GroupCreated')

    return newGroup
}

/** @returns {Promise<_mongo.WithId<_mongo.Document> | boolean | null>} */
export const createUserGroup = async(data: CreateGroupInput) => {
    const stats = await UserModel.reserveUserGroupInstance(data.owner.email)
    if (!stats.modifiedCount) {
        log.info(`Could not reserve group for user ${data.owner.email}`)
        return false
    }

    const rootGroup = await getRootGroup()
    if (!rootGroup) {throw new Error('Root group is missing')}
    data.users = [rootGroup?.owner?.email]

    const group = await createGroup(data)
    await Promise.all([
        addGroupUser(group?.id, group?.owner?.email),
        addGroupUser(group?.id, rootGroup?.owner?.email)
    ])

    return getGroup(group?.id)
}

/** @returns {Promise<_mongo.WithId<_mongo.Document> | null>} */
export const updateGroupName = async(id: string, name: string) => {
    const newGroup = await db.groups.findOneAndUpdate(
        {id: id}
        , {
            $set: {name}
        }
        , {returnDocument: 'after'}
    )

    if (!newGroup) {throw new Error('Group disappeared during update')}
    GroupChangeHandler.sendGroupChange(newGroup, newGroup?.users, false, false, false, [], false, [], 'updated')
    background(log, 'doUpdateDevicesGroupName', GroupChangeHandler.doUpdateDevicesGroupName(newGroup))

    return newGroup
}

export const updateDeviceOriginGroup = (serial: string, group: GroupDocument, signature: string) =>
    GroupChangeHandler.doUpdateDeviceOriginGroup(group, serial, signature)

/** @returns {Promise<_mongo.WithId<_mongo.Document> | boolean | null>} */
export const updateUserGroup = async(group: GroupDocument, data: { duration: number }): Promise<_mongo.WithId<_mongo.Document> | boolean | null> => {
    const stats = await UserModel.updateUserGroupDuration(group.owner.email, group.duration, data.duration)
    if (!stats.modifiedCount && !stats.matchedCount || group.duration !== data.duration) {
        return false
    }

    const newGroup = await db.groups.findOneAndUpdate(
        {id: group.id}
        , {
            $set: data
        }
        , {returnDocument: 'after'}
    )

    const isChangedDates =
        group?.dates?.length !== newGroup?.dates?.length ||
        group?.dates[0].start.getTime() !== newGroup?.dates[0].start.getTime() ||
        group?.dates[0].stop.getTime() !== newGroup?.dates[0].stop.getTime()

    const isActive = newGroup?.isActive
    const isBecomeActive = !group?.isActive && newGroup?.isActive
    const isBecomeUnactive = group?.isActive && !newGroup?.isActive
    const isChangedName = group?.name !== newGroup?.name
    const isChangedClass = group?.class !== newGroup?.class

    if (!newGroup) {throw new Error('Group disappeared during update')}
    GroupChangeHandler.sendGroupChange(newGroup, newGroup?.users, isChangedDates, isChangedClass, false, [], false, [], 'updated')

    if (isBecomeActive && newGroup?.devices?.length) {
        background(log, 'doUpdateDevicesCurrentGroup', GroupChangeHandler.doUpdateDevicesCurrentGroup(newGroup, newGroup?.devices))
    }

    if (isBecomeUnactive && newGroup?.devices?.length) {
        background(log, 'doUpdateDevicesCurrentGroupFromOrigin', GroupChangeHandler.doUpdateDevicesCurrentGroupFromOrigin(newGroup?.devices))
    }

    if (isChangedDates && isActive) {
        background(log, 'doUpdateDevicesCurrentGroupDates', GroupChangeHandler.doUpdateDevicesCurrentGroupDates(newGroup))
    }

    if (isChangedName) {
        background(log, 'doUpdateDevicesGroupName', GroupChangeHandler.doUpdateDevicesGroupName(newGroup))
    }

    return newGroup
}

export const deleteUserGroup = async(id: string) => {
    const group = await getGroup(id)
    if (!group) {
        return 'not found'
    }
    if (group.privilege === apiutil.ROOT) {
        return 'forbidden'
    }

    await db.groups.deleteOne({id})

    await Promise.all(
        group?.users.map(email => db.users.updateOne(
            {email}
            , {
                $pull: {'groups.subscribed': id}
            }
        ))
    )

    await UserModel.releaseUserGroupInstance(group?.owner.email)
    await UserModel.updateUserGroupDuration(group?.owner.email, group?.duration, 0)

    if (apiutil.isOriginGroup(group?.class)) {
        await AllModel.returnDevicesToRoot(group?.devices)
    }
    else {
        await AllModel.updateDevicesCurrentGroupFromOrigin(group?.devices)
    }

    GroupChangeHandler.sendGroupChange(group, group?.users, false, false, false, [], false, [], 'deleted')
    background(log, 'treatGroupDeletion', GroupChangeHandler.treatGroupDeletion(group))

    return 'deleted'
}

/** @returns {Promise<string>} */
export const getDeviceGroupOwner = async(serial: string): Promise<string> => {
    const result = await db.devices.findOne({serial: serial})

    return result?.group?.owner
}

export const addGroupModerator = async(id: string, email: string) => {
    await addGroupUser(id, email)

    return db.groups.updateOne(
        {id: id},
        {
            $addToSet: {
                moderators: email
            }
        }
    )
}

export const removeGroupModerator = async(id: string, email: string) => {
    return db.groups.updateOne(
        {id: id},
        {
            $pull: {
                moderators: email
            }
        }
    )
}

/** @returns {Promise<boolean>} */
export const isGroupModerator = async(id: string, email: string): Promise<boolean> => {
    const group = await db.groups.findOne({
        id: id,
        moderators: email
    })

    return !!group
}
