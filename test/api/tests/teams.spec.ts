import {expectFailure, expectRejected, expectSuccess} from '../helpers/checks.ts'
import type {Api} from '../helpers/client.ts'
import {expect, randomString, test} from '../helpers/fixtures.ts'

async function visibleSerials(api: Api) {
    const body = expectSuccess(await api.GET('/devices', {params: {query: {fields: 'serial'}}}))
    return body.devices.map(device => device.serial)
}

test.describe('Teams @smoke', () => {
    test('creates a team and deletes it', async({admin, teams}) => {
        const created = expectSuccess(await admin.POST('/team', {body: {name: `team-${randomString()}`}}),
            200, 'Team info (created)')
        const id = created.team!.id!
        expectSuccess(await admin.DELETE('/team/{id}/delete', {params: {path: {id}}}), 200, 'Team deleted')
        expectFailure(await admin.GET('/team/{id}', {params: {path: {id}}}), 404, 'Not Found')
        // Named at random when no name is given
        const unnamed = expectSuccess(await admin.POST('/team', {body: {}}), 200, 'Team info (created)')
        teams.track(unnamed.team!.id!)
        expect(unnamed.team?.name).toMatch(/^New_team_/)
    })

    test('lists teams and returns one', async({admin, teams}) => {
        const team = await teams.create()
        const listed = expectSuccess(await admin.GET('/teams'), 200, 'Teams Information')
        expect(listed.teams?.map(listedTeam => listedTeam.id)).toContain(team.id)
        const one = expectSuccess(await admin.GET('/team/{id}', {params: {path: {id: team.id}}}), 200, 'Team info')
        expect(one.team).toMatchObject({id: team.id, name: team.name, users: [], groups: []})
    })

    test('renames a team and changes its members', async({admin, users, groups, teams}) => {
        const team = await teams.create()
        const user = await users.regular()
        const group = await groups.create()
        const updated = expectSuccess(await admin.POST('/team/{id}', {
            params: {path: {id: team.id}},
            body: {name: `${team.name}-renamed`, users: [user.email], groups: [group.id]},
        }), 200, 'Team info')
        expect(updated.team).toMatchObject({name: `${team.name}-renamed`, users: [user.email], groups: [group.id]})

        const ofUser = expectSuccess(await admin.GET('/user/{email}/teams', {params: {path: {email: user.email}}}),
            200, 'User team info')
        expect(ofUser.teams?.map(userTeam => userTeam.id)).toEqual([team.id])
        const ofGroup = expectSuccess(await admin.GET('/groups/{id}/teams', {params: {path: {id: group.id}}}),
            200, 'Groups team info')
        expect(ofGroup.teams?.map(groupTeam => groupTeam.id)).toEqual([team.id])

        const removed = expectSuccess(await admin.DELETE('/team/{id}', {
            params: {path: {id: team.id}},
            body: {users: [user.email], groups: [group.id]},
        }), 200, 'Team info')
        expect(removed.team).toMatchObject({users: [], groups: []})
    })

    test('removes one user or one group', async({admin, users, groups, teams}) => {
        const user = await users.regular()
        const group = await groups.create()
        const team = await teams.create({users: [user.email], groups: [group.id]})
        expect(team).toMatchObject({users: [user.email], groups: [group.id]})

        const withoutUser = expectSuccess(await admin.DELETE('/team/{id}/user/{email}', {
            params: {path: {id: team.id, email: user.email}},
        }), 200, 'Team info')
        expect(withoutUser.team).toMatchObject({users: [], groups: [group.id]})
        const withoutGroup = expectSuccess(await admin.DELETE('/team/{id}/group/{group}', {
            params: {path: {id: team.id, group: group.id}},
        }), 200, 'Team info')
        expect(withoutGroup.team).toMatchObject({users: [], groups: []})
    })

    test('answers 404 for an unknown team', async({admin}) => {
        const id = `team-${randomString()}`
        expectFailure(await admin.GET('/team/{id}', {params: {path: {id}}}), 404, 'Not Found')
        expectFailure(await admin.POST('/team/{id}', {params: {path: {id}}, body: {name: 'x'}}), 404, 'Not Found')
        expectFailure(await admin.DELETE('/team/{id}', {params: {path: {id}}, body: {}}), 404, 'Not Found')
    })

    test('team operations are for admins only', async({users, teams}) => {
        const user = await users.service()
        const team = await teams.create()
        for (const result of [
            await user.api.GET('/teams'),
            await user.api.POST('/team', {body: {}}),
            await user.api.GET('/team/{id}', {params: {path: {id: team.id}}}),
            await user.api.DELETE('/team/{id}/user/{email}', {params: {path: {id: team.id, email: user.email}}}),
            await user.api.DELETE('/team/{id}/group/{group}', {params: {path: {id: team.id, group: 'x'}}}),
            await user.api.DELETE('/team/{id}/delete', {params: {path: {id: team.id}}}),
        ]) {
            expectRejected(result, 403, 'Forbidden: privileged operation (admin)')
        }
    })
})

test.describe('Team access to devices', () => {
    test('a user sees the devices of the groups of their teams', async({
        admin, users, groups, teams, firstDeviceSerial,
    }) => {
        const team = await teams.create()
        const user = await users.service()
        expect(await visibleSerials(user.api)).toContain(firstDeviceSerial)

        const group = await groups.create()
        expectSuccess(await admin.PUT('/groups/{id}/devices', {
            params: {path: {id: group.id}},
            body: {serials: firstDeviceSerial},
        }), 200, 'Added (group devices)')
        expect(await visibleSerials(user.api)).not.toContain(firstDeviceSerial)

        expectSuccess(await admin.POST('/team/{id}', {params: {path: {id: team.id}}, body: {groups: [group.id]}}))
        expect(await visibleSerials(user.api)).not.toContain(firstDeviceSerial)

        expectSuccess(await admin.POST('/team/{id}', {params: {path: {id: team.id}}, body: {users: [user.email]}}))
        expect(await visibleSerials(user.api)).toContain(firstDeviceSerial)

        expectSuccess(await admin.DELETE('/team/{id}/user/{email}', {params: {path: {id: team.id, email: user.email}}}))
        expect(await visibleSerials(user.api)).not.toContain(firstDeviceSerial)
    })

    test('adding a group to a team gives its members the devices', async({
        admin, users, groups, teams, firstDeviceSerial,
    }) => {
        const team = await teams.create()
        const user = await users.service()
        const [first, second] = [await groups.create(), await groups.create()]
        expectSuccess(await admin.PUT('/groups/{id}/devices', {
            params: {path: {id: first.id}},
            body: {serials: firstDeviceSerial},
        }), 200, 'Added (group devices)')
        expectSuccess(await admin.POST('/team/{id}', {params: {path: {id: team.id}}, body: {groups: [first.id]}}))
        expectSuccess(await admin.POST('/team/{id}', {params: {path: {id: team.id}}, body: {users: [user.email]}}))
        expect(await visibleSerials(user.api)).toContain(firstDeviceSerial)

        const both = expectSuccess(await admin.POST('/team/{id}', {
            params: {path: {id: team.id}},
            body: {groups: [first.id, second.id]},
        }))
        expect(both.team?.groups?.sort()).toEqual([first.id, second.id].sort())
    })
})
