import { Response } from 'express'
import TeamModel from '../../../db/models/team/index.js'
import * as apiutil from '../../../util/apiutil.js'
import { publishTeam } from '../../../util/apiutil.js'
import { compactId } from '../../../util/id.js'
import type { ApiRequest } from '../types.js'


async function getTeams(req: ApiRequest, res: Response) {
    const teams = await TeamModel.getTeams()
    const response = teams?.map(team => publishTeam(team)) ?? []
    apiutil.respond(res, 200, 'Teams Information', {teams: response})
}

function getTeamById(req: ApiRequest, res: Response) {
    const teamId = req.params.id
    return TeamModel.getTeamById(teamId)
        .then((team) => {
            if (!team) {
                return apiutil.respond(res, 404, 'Not Found')
            }
            apiutil.respond(res, 200, 'Team info', {team: publishTeam(team)})
        })
        .catch(() => {
            apiutil.internalError(res, 'Failed')
        })
}

async function createTeam(req: ApiRequest, res: Response) {
    const teamName = req.body.name ?? 'New_team_' + compactId()

    let users = req.body.users
    let groups = req.body.groups

    if (!users) {
        users = []
    }
    if (!groups) {
        groups = []
    }

    const team = await TeamModel.createTeam(teamName, groups, users)
    return apiutil.respond(res, 200, 'Team info (created)', {team: publishTeam(team)})
}

async function updateTeam(req: ApiRequest, res: Response) {
    return groupBulkOperations(req, res, 'update')
}

async function removeFromTeam(req: ApiRequest, res: Response) {
    return groupBulkOperations(req, res, 'delete')
}

async function groupBulkOperations(req: ApiRequest, res: Response, operation: string) {
    const teamId = req.params.id
    let users = req.body.users
    let groups = req.body.groups
    let name = req.body.name

    let team = await TeamModel.getTeamById(teamId)
    if (!team) {
        return apiutil.respond(res, 404, 'Not Found')
    }

    if (!users) {
        users = []
    }
    if (!groups) {
        groups = []
    }

    if (operation === 'update') {
        for (const user of users) {
            await TeamModel.addUserToTeam(teamId, user)
        }
        for (const group of groups) {
            await TeamModel.addGroupToTeam(teamId, group)
        }
    }
    if (operation === 'delete') {
        await TeamModel.removeUsersFromTeam(teamId, users)
        await TeamModel.removeGroupsFromTeam(teamId, groups)
    }

    if (name) {
        await TeamModel.updateTeamName(teamId, name)
    }

    team = await TeamModel.getTeamById(teamId)
    apiutil.respond(res, 200, 'Team info', {team: publishTeam(team)})
}

async function removeUserFromTeam(req: ApiRequest, res: Response) {
    const teamId = req.params.id
    const email = req.params.email

    await TeamModel.removeUserFromTeam(teamId, email)

    const team = await TeamModel.getTeamById(teamId)
    apiutil.respond(res, 200, 'Team info', {team: publishTeam(team)})
}

async function removeGroupFromTeam(req: ApiRequest, res: Response) {
    const teamId = req.params.id
    const group = req.params.group

    await TeamModel.removeGroupFromTeam(teamId, group)

    const team = await TeamModel.getTeamById(teamId)
    apiutil.respond(res, 200, 'Team info', {team: publishTeam(team)})
}

async function getUserTeams(req: ApiRequest, res: Response) {
    const email = req.params.email

    const teams = await TeamModel.getTeamsByUser(email)
    const response = teams?.map(team => publishTeam(team)) ?? []
    apiutil.respond(res, 200, 'User team info', {teams: response})
}

async function getGroupsTeams(req: ApiRequest, res: Response) {
    const group = req.params.id
    const teams = await TeamModel.getTeamsByGroup(group)
    const response = teams?.map(team => publishTeam(team)) ?? []
    apiutil.respond(res, 200, 'Groups team info', {teams: response})
}

async function deleteTeam(req: ApiRequest, res: Response) {
    const teamId = req.params.id
    await TeamModel.deleteTeam(teamId)
    apiutil.respond(res, 200, 'Team deleted')
}

export { createTeam,deleteTeam,getGroupsTeams,getTeamById,getTeams,getUserTeams,removeFromTeam,removeGroupFromTeam,removeUserFromTeam,updateTeam }
export default {
    getTeams: getTeams,
    getTeamById: getTeamById,
    createTeam: createTeam,
    updateTeam: updateTeam,
    removeFromTeam: removeFromTeam,
    removeUserFromTeam: removeUserFromTeam,
    removeGroupFromTeam: removeGroupFromTeam,
    getUserTeams: getUserTeams,
    getGroupsTeams: getGroupsTeams,
    deleteTeam: deleteTeam,
}
