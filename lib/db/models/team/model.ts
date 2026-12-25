import { compactId } from '../../../util/id.js'
/* *
 * Copyright 2025 contains code contributed by V Kontakte LLC - Licensed under the Apache license 2.0
 * */

import logger from '../../../util/logger.js'
import db from '../../index.js'
import { addGroupUser,removeGroupUser } from '../group/model.js'

import * as _mongo from 'mongodb'

const log = logger.createLogger('dbapi:team')

export const createTeam = async(name: string, groups: string[], users: string[]) => {
    const teamId = compactId()
    await db.teams.insertOne({id: teamId, name: name, groups: groups, users: users})
    await updateGroupsAndUsers(teamId)
    return await getTeamById(teamId)
}


/** @returns {Promise<Array<_mongo.WithId<import('../../documents.js').TeamDocument>> | null>} */
export const getTeams = async(): Promise<Array<_mongo.WithId<import('../../documents.js').TeamDocument>> | null> => {
    return db.teams.find({}).toArray()
}


/** @returns {Promise<_mongo.WithId<import('../../documents.js').TeamDocument> | null>} */
export const getTeamById = async(id: string): Promise<_mongo.WithId<import('../../documents.js').TeamDocument> | null> => {
    return db.teams.findOne({id: id})
}

export const updateTeamName = async(teamId: string, name: string) => {
    return db.teams.findOneAndUpdate(
        {
            id: teamId
        },
        {
            $set: {
                name: name
            }
        }
    )
}


/** @returns {Promise<_mongo.WithId<import('../../documents.js').TeamDocument> | null>} */
export const addGroupToTeam = async(teamId: string, group: string): Promise<_mongo.WithId<import('../../documents.js').TeamDocument> | null> => {
    const result = await db.teams.findOneAndUpdate(
        {
            id: teamId
        },
        {
            $addToSet: {
                groups: group
            }
        }
    )
    await updateGroupsAndUsers(teamId)
    return result
}

/** @returns {Promise<_mongo.WithId<import('../../documents.js').TeamDocument> | null>} */
export const removeGroupFromTeam = async(teamId: string, group: string): Promise<_mongo.WithId<import('../../documents.js').TeamDocument> | null> => {
    const result = await db.teams.findOneAndUpdate(
        {
            id: teamId
        },
        {
            $pull: {
                groups: group
            }
        }
    )
    await removeGroupFromTeamUsers(teamId, group)
    return result
}

/** @returns {Promise<_mongo.UpdateResult<import('../../documents.js').TeamDocument> | null>} */
export const removeGroupsFromTeam = async(teamId: string, groups: string[]): Promise<_mongo.UpdateResult<import('../../documents.js').TeamDocument> | null> => {
    const result = await db.teams.updateMany(
        {
            id: teamId
        },
        {
            $pullAll: {
                groups: groups
            }
        }
    )
    for (const group of groups) {
        await removeGroupFromTeamUsers(teamId, group)
    }
    return result
}

/** @returns {Promise<_mongo.WithId<import('../../documents.js').TeamDocument> | null>} */
export const addUserToTeam = async(teamId: string, user: string): Promise<_mongo.WithId<import('../../documents.js').TeamDocument> | null> => {
    const result = await db.teams.findOneAndUpdate(
        {
            id: teamId
        },
        {
            $addToSet: {
                users: user
            }
        }
    )
    await updateGroupsAndUsers(teamId)
    return result
}

/** @returns {Promise<_mongo.WithId<import('../../documents.js').TeamDocument> | null>} */
export const removeUserFromTeam = async(teamId: string, user: string): Promise<_mongo.WithId<import('../../documents.js').TeamDocument> | null> => {
    const result = await db.teams.findOneAndUpdate(
        {
            id: teamId
        },
        {
            $pull: {
                users: user
            }
        }
    )

    await removeUserFromTeamGroups(teamId, user)
    return result
}

/** @returns {Promise<_mongo.UpdateResult<import('../../documents.js').TeamDocument> | null>} */
export const removeUsersFromTeam = async(teamId: string, users: string[]): Promise<_mongo.UpdateResult<import('../../documents.js').TeamDocument> | null> => {
    const result = await db.teams.updateMany(
        {
            id: teamId
        },
        {
            $pullAll: {
                users: users
            }
        }
    )

    for (const user of users) {
        await removeUserFromTeamGroups(teamId, user)
    }
    return result
}

/** @returns {Promise<Array<_mongo.WithId<import('../../documents.js').TeamDocument>> | null>} */
export const getTeamsByUser = async(email: string): Promise<Array<_mongo.WithId<import('../../documents.js').TeamDocument>> | null> => {
    return db.teams.find({users: {$in: [email]}}).toArray()
}

/** @returns {Promise<Array<_mongo.WithId<import('../../documents.js').TeamDocument>> | null>} */
export const getTeamsByGroup = async(group: string): Promise<Array<_mongo.WithId<import('../../documents.js').TeamDocument>> | null> => {
    return db.teams.find({groups: {$in: [group]}}).toArray()
}

/** @returns {Promise<_mongo.DeleteResult| null>} */
export const deleteTeam = async(id: string): Promise<_mongo.DeleteResult| null> => {
    await removeGroupsAndUsers(id)
    return db.teams.deleteOne({id: id})
}

const updateGroupsAndUsers = async(/** @type {string} */ teamId: string) => {
    log.debug(`updateGroupsAndUsers for ${teamId}`)
    const team = await getTeamById(teamId)
    for (const group of (team?.groups ?? [])) {
        for (const user of (team?.users ?? [])) {
            await addGroupUser(group, user)
        }
    }
}

const removeGroupsAndUsers = async(teamId: string) => {
    log.debug(`removeGroupsAndUsers for ${teamId}`)
    const team = await getTeamById(teamId)
    for (const groupId of (team?.groups ?? [])) {
        for (const userEmail of (team?.users ?? [])) {
            await removeGroupUser(groupId, userEmail)
        }
    }
}

const removeUserFromTeamGroups = async(teamId: string, user: string) => {
    const team = await getTeamById(teamId)
    for (const group of (team?.groups ?? [])) {
        await removeGroupUser(group, user)
    }
}

const removeGroupFromTeamUsers = async(teamId: string, group: string) => {
    const team = await getTeamById(teamId)
    for (const user of (team?.users ?? [])) {
        await removeGroupUser(group, user)
    }
}
