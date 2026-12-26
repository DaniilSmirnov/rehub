import {
    expectFailure, expectFakeDevice, expectNoFields, expectSelectedFields, expectSuccess, expectValidationError,
    INVALID_FIELDS, SELECTED_FIELDS,
} from '../helpers/checks.ts'
import type {Api} from '../helpers/client.ts'
import {expect, FAKE_DEVICES, FAKE_MODEL, randomString, test} from '../helpers/fixtures.ts'
import type {Schemas} from '../helpers/types.ts'

const MINUTE = 60_000
const at = (base: number, minutes: number) => new Date(base + minutes * MINUTE).toISOString()

async function expectDeviceInGroup(admin: Api, serial: string, groupId: string, groupName?: string) {
    await expect.poll(async() => {
        const body = expectSuccess(await admin.GET('/devices/{serial}', {params: {path: {serial}}}), 200, 'Device Information')
        return body.device.group
    }).toMatchObject({id: groupId, ...(groupName && {name: groupName})})
    const group = expectSuccess(await admin.GET('/groups/{id}', {params: {path: {id: groupId}}}), 200, 'Group Information')
    expect(group.group?.devices).toContain(serial)
}

test.describe('GET /groups @smoke', () => {
    test('lists groups', async({admin}) => {
        const body = expectSuccess(await admin.GET('/groups'), 200, 'Groups Information')
        expect(body.groups?.length).toBeGreaterThan(0)
    })

    test('returns only the asked fields', async({admin}) => {
        const body = expectSuccess(await admin.GET('/groups', {params: {query: {fields: 'id,name'}}}))
        for (const group of body.groups ?? []) {
            expect(Object.keys(group).sort()).toEqual(['id', 'name'])
        }
    })

    test('selects the groups a user owns or is a member of', async({admin, users, groups}) => {
        const user = await users.service()
        const owned = await groups.create({}, user.api)
        const member = await groups.create()
        expectSuccess(await admin.PUT('/groups/{id}/users/{email}', {params: {path: {id: member.id, email: user.email}}}))

        const ids = (groups?: {id?: string}[]) => (groups ?? []).map(group => group.id)
        const asOwner = expectSuccess(await user.api.GET('/groups', {params: {query: {owner: true}}}))
        expect(ids(asOwner.groups)).toEqual([owned.id])
        const asMember = expectSuccess(await user.api.GET('/groups', {params: {query: {owner: false}}}))
        expect(ids(asMember.groups)).toContain(member.id)
        expect(ids(asMember.groups)).not.toContain(owned.id)
        const all = expectSuccess(await user.api.GET('/groups'))
        expect(ids(all.groups)).toEqual(expect.arrayContaining([owned.id, member.id]))
    })

    test('shows every group once the user is an admin', async({admin, users, groups}) => {
        await groups.create()
        const user = await users.service()
        const before = expectSuccess(await user.api.GET('/groups')).groups ?? []
        expectSuccess(await admin.POST('/users/grantAdmin/{email}', {params: {path: {email: user.email}}}))
        const after = expectSuccess(await user.api.GET('/groups')).groups ?? []
        // Common aside, the admin sees the admin's group the user was not a member of
        expect(after.length - 1).toBeGreaterThan(before.length)
    })
})

test.describe('GET /groups/{id}', () => {
    test('returns a group, or only the asked fields', async({admin, groups}) => {
        const group = await groups.create()
        const body = expectSuccess(await admin.GET('/groups/{id}', {params: {path: {id: group.id}}}), 200, 'Group Information')
        expect(body.group).toMatchObject({id: group.id, name: group.name, class: 'once', state: 'ready'})
        const some = expectSuccess(await admin.GET('/groups/{id}', {params: {path: {id: group.id}, query: {fields: 'name'}}}))
        expect(some.group).toEqual({name: group.name})
    })

    test('answers 404 for an unknown group', async({admin}) => {
        expectFailure(await admin.GET('/groups/{id}', {params: {path: {id: `group-${randomString()}`}}}),
            404, 'Not Found (group)')
    })
})

test.describe('Group lifecycle', () => {
    test('creates and deletes a once group', async({admin, groups}) => {
        const name = `Test-run-${randomString()}`
        const created = expectSuccess(await admin.POST('/groups', {body: {name}}), 201, 'Created')
        const group = created.group as {id: string}
        groups.track(group.id)
        expect(created.group).toMatchObject({name, class: 'once', state: 'ready'})
        expectSuccess(await admin.DELETE('/groups/{id}', {params: {path: {id: group.id}}}), 200, 'Deleted (groups)')
        expectFailure(await admin.DELETE('/groups/{id}', {params: {path: {id: group.id}}}), 404, 'Not Found (groups)')
    })

    test('names a group when no name is given', async({admin, groups}) => {
        const created = expectSuccess(await admin.POST('/groups', {body: {}}), 201)
        groups.track((created.group as {id: string}).id)
        expect(created.group?.name).toMatch(/^New_/)
    })

    test('deletes several groups at once', async({admin, groups}) => {
        const first = await groups.create()
        const second = await groups.create()
        expectSuccess(await admin.DELETE('/groups', {body: {ids: `${first.id},${second.id}`}}), 200, 'Deleted (group)')
        for (const id of [first.id, second.id]) {
            expectFailure(await admin.GET('/groups/{id}', {params: {path: {id}}}), 404)
        }
        expectFailure(await admin.DELETE('/groups', {body: {ids: first.id}}), 404, 'Not Found (group)')
    })

    test('deletes every group a user owns', async({users, groups}) => {
        const user = await users.service()
        const first = await groups.create({}, user.api)
        const second = await groups.create({}, user.api)
        expectSuccess(await user.api.DELETE('/groups', {body: {}}), 200, 'Deleted (group)')
        for (const id of [first.id, second.id]) {
            expectFailure(await user.api.GET('/groups/{id}', {params: {path: {id}}}), 404)
        }
    })

    test('does not let a member delete the group', async({admin, users, groups}) => {
        const user = await users.service()
        const group = await groups.create()
        expectSuccess(await admin.PUT('/groups/{id}/users/{email}', {params: {path: {id: group.id, email: user.email}}}))
        expectFailure(await user.api.DELETE('/groups/{id}', {params: {path: {id: group.id}}}), 403, 'Forbidden (groups)')
    })

    test('does not let anyone delete the root group', async({admin, commonGroupId}) => {
        expectFailure(await admin.DELETE('/groups/{id}', {params: {path: {id: commonGroupId}}}), 403, 'Forbidden (groups)')
    })

    test('creates a pending group, reschedules it and renames it once ready', async({admin, groups}) => {
        const now = Date.now()
        const group = await groups.create({state: 'pending'})
        const rescheduled = expectSuccess(await admin.PUT('/groups/{id}', {
            params: {path: {id: group.id}},
            body: {startTime: at(now, 5), stopTime: at(now, 35), state: 'ready'},
        }), 200, 'Updated (group)')
        expect(rescheduled.group).toMatchObject({state: 'ready', dates: [{start: at(now, 5), stop: at(now, 35)}]})

        // Once ready, only the name may change
        expectFailure(await admin.PUT('/groups/{id}', {
            params: {path: {id: group.id}},
            body: {stopTime: at(now, 40)},
        }), 403, 'Forbidden (only name can be updated)')
        expectSuccess(await admin.PUT('/groups/{id}', {
            params: {path: {id: group.id}},
            body: {name: group.name},
        }), 200, 'Unchanged (group)')
        const renamed = expectSuccess(await admin.PUT('/groups/{id}', {
            params: {path: {id: group.id}},
            body: {name: `${group.name}-renamed`},
        }), 200, 'Updated (group)')
        expect(renamed.group?.name).toBe(`${group.name}-renamed`)
    })

    test('refuses updates from users who cannot edit the group', async({users, groups}) => {
        const user = await users.service()
        const group = await groups.create()
        // A user who is not even a member does not see the group
        expectFailure(await user.api.PUT('/groups/{id}', {params: {path: {id: group.id}}, body: {name: 'x'}}),
            404, 'Not Found (group)')
    })

    test('the scheduler deletes an expired once group', async({admin, groups}) => {
        const now = Date.now()
        const group = await groups.create({state: 'pending'})
        expectSuccess(await admin.PUT('/groups/{id}', {
            params: {path: {id: group.id}},
            body: {state: 'ready', startTime: at(now, -15), stopTime: at(now, -5)},
        }), 200, 'Updated (group)')
        await expect.poll(async() => (await admin.GET('/groups/{id}', {params: {path: {id: group.id}}})).response.status,
            {timeout: 15_000}).toBe(404)
    })
})

test.describe('Group schedule validation', () => {
    const cases: {name: string; payload: Schemas['GroupPayload']; description: string}[] = [
        {
            name: 'a stop time before the start',
            payload: {startTime: at(Date.now(), 10), stopTime: at(Date.now(), 5)},
            description: 'Bad Request (Invalid life time: startTime >= stopTime)',
        },
        {
            name: 'a life time longer than the class allows',
            payload: {class: 'hourly', repetitions: 1, startTime: at(Date.now(), 0), stopTime: at(Date.now(), 120)},
            description: 'Bad Request (Invalid Life time & class combination: life time > class duration)',
        },
        {
            name: 'repetitions on a once group',
            payload: {class: 'once', repetitions: 2},
            description: 'Bad Request (Invalid class & repetitions combination)',
        },
        {
            name: 'a repeated class without repetitions',
            payload: {class: 'daily', repetitions: 0},
            description: 'Bad Request (Invalid class & repetitions combination)',
        },
        {
            name: 'more repetitions than the quota',
            payload: {class: 'daily', repetitions: 11},
            description: 'Bad Request (Invalid repetitions value)',
        },
    ]
    for (const {name, payload, description} of cases) {
        test(`refuses ${name}`, async({admin}) => {
            const body = {name: `Invalid-${randomString()}`, ...payload}
            if (body.class === 'daily' && body.repetitions) {
                // A daily group may last a day at most
                Object.assign(body, {startTime: at(Date.now(), 0), stopTime: at(Date.now(), 60)})
            }
            expectFailure(await admin.POST('/groups', {body}), 400, description)
        })
    }

    test('refuses a start time that is not a date-time', async({admin}) => {
        expectValidationError(await admin.POST('/groups', {body: {startTime: 'yesterday'}}),
            'startTime', 'must match format "date-time"')
    })

    test('refuses privileged classes to users', async({users}) => {
        const user = await users.service()
        expectFailure(await user.api.POST('/groups', {body: {class: 'bookable'}}), 403, 'Forbidden (unauthorized class)')
    })

    test('creates a repeated group', async({groups}) => {
        const now = Date.now()
        const group = await groups.create({class: 'daily', repetitions: 2, startTime: at(now, 0), stopTime: at(now, 60)})
        expect(group.dates).toHaveLength(2)
    })

    test('stops at the groups number quota', async({admin, users, groups}) => {
        const user = await users.service()
        expectSuccess(await admin.PUT('/users/{email}/groupsQuotas', {params: {path: {email: user.email}, query: {number: 1}}}))
        await groups.create({}, user.api)
        expectFailure(await user.api.POST('/groups', {body: {}}), 403, 'Forbidden (groups number quota is reached)')
    })
})

test.describe('Group devices @smoke', () => {
    test('lists the devices of the Common group', async({admin, commonGroupId}) => {
        const body = expectSuccess(await admin.GET('/groups/{id}/devices', {params: {path: {id: commonGroupId}}}),
            200, 'Devices Information')
        const devices = body.devices.filter(device => device.model === FAKE_MODEL)
        expect(devices).toHaveLength(FAKE_DEVICES)
        devices.forEach(expectFakeDevice)
    })

    test('ignores empty fields', async({admin, commonGroupId}) => {
        const body = expectSuccess(await admin.GET('/groups/{id}/devices', {params: {path: {id: commonGroupId}, query: {fields: ''}}}))
        body.devices.filter(device => device.model === FAKE_MODEL).forEach(expectFakeDevice)
    })

    test('returns the asked fields', async({admin, commonGroupId}) => {
        const body = expectSuccess(await admin.GET('/groups/{id}/devices', {
            params: {path: {id: commonGroupId}, query: {fields: SELECTED_FIELDS}},
        }))
        body.devices.filter(device => device.serial?.startsWith('fake-')).forEach(expectSelectedFields)
    })

    test('drops fields that do not exist @regression', async({admin, commonGroupId}) => {
        const body = expectSuccess(await admin.GET('/groups/{id}/devices', {
            params: {path: {id: commonGroupId}, query: {fields: INVALID_FIELDS}},
        }))
        expect(body.devices.length).toBeGreaterThanOrEqual(FAKE_DEVICES)
        body.devices.forEach(expectNoFields)
    })

    test('lists the devices a transient group could book', async({admin, groups, devicesSerial}) => {
        const group = await groups.create()
        const body = expectSuccess(await admin.GET('/groups/{id}/devices', {
            params: {path: {id: group.id}, query: {bookable: true}},
        }), 200, 'Devices Information')
        expect(body.devices.map(device => device.serial)).toEqual(expect.arrayContaining(devicesSerial))
    })

    test('lists the bookable devices of the owner when an admin asks', async({users, groups, admin, devicesSerial}) => {
        const user = await users.service()
        const group = await groups.create({}, user.api)
        const body = expectSuccess(await admin.GET('/groups/{id}/devices', {
            params: {path: {id: group.id}, query: {bookable: true}},
        }))
        expect(body.devices.map(device => device.serial)).toEqual(expect.arrayContaining(devicesSerial))
    })

    test('refuses bookable devices of an origin group', async({admin, commonGroupId}) => {
        expectFailure(await admin.GET('/groups/{id}/devices', {params: {path: {id: commonGroupId}, query: {bookable: true}}}),
            400, 'Bad Request (group is not transient)')
    })

    test('answers 404 for an unknown group @regression', async({admin}) => {
        expectFailure(await admin.GET('/groups/{id}/devices', {params: {path: {id: `group-${randomString()}`}}}),
            404, 'Not Found (group)')
    })

    test('returns each device of the Common group', async({admin, commonGroupId, devicesSerial}) => {
        for (const serial of devicesSerial) {
            const body = expectSuccess(await admin.GET('/groups/{id}/devices/{serial}', {
                params: {path: {id: commonGroupId, serial}},
            }), 200, 'Device Information')
            expect(body.device.serial).toBe(serial)
            expectFakeDevice(body.device)
        }
    })

    test('answers 404 for a device out of the group @regression', async({admin, commonGroupId, firstDeviceSerial}) => {
        expectFailure(await admin.GET('/groups/{id}/devices/{serial}', {
            params: {path: {id: commonGroupId, serial: `serial-${randomString()}`}},
        }), 404, 'Not Found (device)')
        expectFailure(await admin.GET('/groups/{id}/devices/{serial}', {
            params: {path: {id: `group-${randomString()}`, serial: firstDeviceSerial}},
        }), 404, 'Not Found (group)')
    })

    test('adds devices to a transient group and removes them', async({admin, groups, devicesSerial}) => {
        const group = await groups.create()
        const [first, second, third] = devicesSerial
        const added = expectSuccess(await admin.PUT('/groups/{id}/devices', {
            params: {path: {id: group.id}},
            body: {serials: `${first},${second}`},
        }), 200, 'Added (group devices)')
        expect(added.group?.devices?.sort()).toEqual([first, second].sort())
        await expectDeviceInGroup(admin, first, group.id, group.name)

        expectSuccess(await admin.PUT('/groups/{id}/devices/{serial}', {params: {path: {id: group.id, serial: third}}}),
            200, 'Added (group devices)')
        const listed = expectSuccess(await admin.GET('/groups/{id}/devices', {params: {path: {id: group.id}}}))
        expect(listed.devices.map(device => device.serial).sort()).toEqual([first, second, third].sort())

        const one = expectSuccess(await admin.DELETE('/groups/{id}/devices/{serial}', {params: {path: {id: group.id, serial: third}}}),
            200, 'Removed (group devices)')
        expect(one.group?.devices?.sort()).toEqual([first, second].sort())
        const rest = expectSuccess(await admin.DELETE('/groups/{id}/devices', {params: {path: {id: group.id}}, body: {}}),
            200, 'Removed (group devices)')
        expect(rest.group?.devices).toEqual([])
        expectSuccess(await admin.DELETE('/groups/{id}/devices', {params: {path: {id: group.id}}, body: {}}),
            200, 'Unchanged (group devices)')
        expectFailure(await admin.DELETE('/groups/{id}/devices/{serial}', {params: {path: {id: group.id, serial: first}}}),
            404, 'Not Found (group devices)')
    })

    test('adds the free devices when no serial is given', async({admin, groups, devicesSerial}) => {
        const group = await groups.create()
        const added = expectSuccess(await admin.PUT('/groups/{id}/devices', {params: {path: {id: group.id}}, body: {}}),
            200, 'Added (group devices)')
        expect(added.group?.devices).toEqual(expect.arrayContaining(devicesSerial))
    })

    test('refuses devices booked by another group in the same period', async({admin, groups, firstDeviceSerial}) => {
        const first = await groups.create()
        expectSuccess(await admin.PUT('/groups/{id}/devices/{serial}', {params: {path: {id: first.id, serial: firstDeviceSerial}}}))
        const second = await groups.create()
        expectFailure(await admin.PUT('/groups/{id}/devices/{serial}', {params: {path: {id: second.id, serial: firstDeviceSerial}}}),
            403, 'Forbidden (device(s) are busy in the required schedule period)')
    })

    test('answers 409 when not enough devices are free', async({admin, groups}) => {
        const group = await groups.create()
        expectFailure(await admin.PUT('/groups/{id}/devices', {
            params: {path: {id: group.id}},
            // amount is how the autotests API fills a group; it is not in the spec's payload
            body: {amount: 1000, needAmount: true} as {serials?: string},
        }), 409, 'Cant create group. Not enough free devices')
    })

    test('refuses device changes of an origin group here', async({admin, commonGroupId, firstDeviceSerial}) => {
        expectFailure(await admin.PUT('/groups/{id}/devices/{serial}', {params: {path: {id: commonGroupId, serial: firstDeviceSerial}}}),
            400, 'Bad Request (use admin API for bookable/standard groups)')
        expectFailure(await admin.DELETE('/groups/{id}/devices/{serial}', {params: {path: {id: commonGroupId, serial: firstDeviceSerial}}}),
            400, 'Bad Request (use admin API for bookable/standard groups)')
    })

    test('answers 404 when changing devices of an unknown group', async({admin, firstDeviceSerial}) => {
        const id = `group-${randomString()}`
        expectFailure(await admin.PUT('/groups/{id}/devices', {params: {path: {id}}, body: {serials: firstDeviceSerial}}),
            404, 'Not Found (group)')
        expectFailure(await admin.DELETE('/groups/{id}/devices', {params: {path: {id}}, body: {}}), 404, 'Not Found (group)')
    })

    test('refuses to reschedule a group onto booked devices (409)', async({admin, users, groups, devicesSerial}) => {
        const start = new Date(Math.floor(Date.now() / 1000) * 1000).getTime()
        const first = await groups.create({startTime: at(start, 0), stopTime: at(start, 10)})
        expectSuccess(await admin.PUT('/groups/{id}/devices', {
            params: {path: {id: first.id}},
            body: {serials: devicesSerial.slice(0, 2).join(',')},
        }), 200, 'Added (group devices)')

        const user = await users.service()
        const second = await groups.create({startTime: at(start, 10), stopTime: at(start, 20)}, user.api)
        expectSuccess(await admin.PUT('/groups/{id}/devices', {
            params: {path: {id: second.id}},
            body: {serials: devicesSerial.slice(2).join(',')},
        }), 200, 'Added (group devices)')

        const conflict = await groups.create({state: 'pending', startTime: at(start, 21), stopTime: at(start, 31)})
        expectSuccess(await admin.PUT('/groups/{id}/devices', {
            params: {path: {id: conflict.id}},
            body: {serials: devicesSerial.join(',')},
        }), 200, 'Added (group devices)')

        const result = await admin.PUT('/groups/{id}', {
            params: {path: {id: conflict.id}},
            body: {startTime: at(start, 5), stopTime: at(start, 15)},
        })
        expect(result.response.status).toBe(409)
        const body = result.error as unknown as Schemas['ConflictsResponse']
        expect(body).toMatchObject({success: false, description: 'Conflicts Information'})
        expect(body.conflicts?.[0].devices?.sort()).toEqual(devicesSerial.slice(0, 2).sort())
    })
})

test.describe('Origin groups', () => {
    test('a device returns to its origin groups as groups are deleted', async({
        admin, users, groups, commonGroupId, firstDeviceSerial,
    }) => {
        const bookable = await groups.create({class: 'bookable'})
        expectSuccess(await admin.PUT('/devices/groups/{id}', {
            params: {path: {id: bookable.id}},
            body: {serials: firstDeviceSerial},
        }), 200, 'Updated (devices)')

        const user = await users.service()
        expectSuccess(await admin.PUT('/groups/{id}/users/{email}', {params: {path: {id: bookable.id, email: user.email}}}),
            200, 'Added (group users)')
        const once = await groups.create({}, user.api)
        expectSuccess(await admin.PUT('/groups/{id}/devices/{serial}', {params: {path: {id: once.id, serial: firstDeviceSerial}}}),
            200, 'Added (group devices)')

        // A bookable group cannot go while one of its devices is booked
        expectFailure(await admin.DELETE('/groups/{id}', {params: {path: {id: bookable.id}}}), 403, 'Forbidden (groups)')
        expectSuccess(await user.api.DELETE('/groups/{id}', {params: {path: {id: once.id}}}), 200, 'Deleted (groups)')
        await expectDeviceInGroup(admin, firstDeviceSerial, bookable.id, bookable.name)

        expectSuccess(await admin.DELETE('/groups/{id}', {params: {path: {id: bookable.id}}}), 200, 'Deleted (groups)')
        await expectDeviceInGroup(admin, firstDeviceSerial, commonGroupId, 'Common')
    })

    test('moves devices to an origin group and back', async({admin, groups, commonGroupId, devicesSerial}) => {
        const standard = await groups.create({class: 'standard'})
        const [first, second] = devicesSerial
        const moved = expectSuccess(await admin.PUT('/devices/{serial}/groups/{id}', {
            params: {path: {id: standard.id, serial: first}},
        }), 200, 'Updated (devices)')
        // The single-device route answers like the list one: devices, not device as the spec says
        const [device] = (moved as unknown as {devices: {serial: string; group: {id: string}}[]}).devices
        expect(device).toMatchObject({serial: first, group: {id: standard.id}})
        expectSuccess(await admin.PUT('/devices/groups/{id}', {params: {path: {id: standard.id}}, body: {serials: second}}),
            200, 'Updated (devices)')
        await expectDeviceInGroup(admin, second, standard.id)

        expectSuccess(await admin.DELETE('/devices/{serial}/groups/{id}', {params: {path: {id: standard.id, serial: first}}}),
            200, 'Updated (devices)')
        await expectDeviceInGroup(admin, first, commonGroupId)
        // Without serials, every device of the group goes back
        expectSuccess(await admin.DELETE('/devices/groups/{id}', {params: {path: {id: standard.id}}, body: {}}),
            200, 'Updated (devices)')
        await expectDeviceInGroup(admin, second, commonGroupId)
    })

    test('refuses a transient group as an origin', async({admin, groups, firstDeviceSerial}) => {
        const once = await groups.create()
        expectFailure(await admin.PUT('/devices/{serial}/groups/{id}', {params: {path: {id: once.id, serial: firstDeviceSerial}}}),
            400, 'Bad Request (this group cannot act as an origin one)')
    })

    test('refuses to move a device that is booked', async({admin, groups, firstDeviceSerial}) => {
        const once = await groups.create()
        expectSuccess(await admin.PUT('/groups/{id}/devices/{serial}', {params: {path: {id: once.id, serial: firstDeviceSerial}}}))
        const bookable = await groups.create({class: 'bookable'})
        expectFailure(await admin.PUT('/devices/{serial}/groups/{id}', {params: {path: {id: bookable.id, serial: firstDeviceSerial}}}),
            403, 'Forbidden (device is currently booked)')
    })
})

test.describe('Group users and moderators', () => {
    test('adds users to a group and removes them', async({admin, users, groups}) => {
        const group = await groups.create()
        const first = await users.regular()
        const second = await users.regular()

        const added = expectSuccess(await admin.PUT('/groups/{id}/users', {
            params: {path: {id: group.id}},
            body: {emails: `${first.email},${second.email}`},
        }), 200, 'Added (group users)')
        expect(added.group?.users).toEqual(expect.arrayContaining([first.email, second.email]))
        expectSuccess(await admin.PUT('/groups/{id}/users', {
            params: {path: {id: group.id}},
            body: {emails: first.email},
        }), 200, 'Unchanged (group users)')

        const listed = expectSuccess(await admin.GET('/groups/{id}/users', {params: {path: {id: group.id}}}), 200, 'Users Information')
        expect(listed.users.map(user => user.email)).toEqual(expect.arrayContaining([first.email, second.email]))
        const one = expectSuccess(await admin.GET('/groups/{id}/users/{email}', {params: {path: {id: group.id, email: first.email}}}),
            200, 'User Information')
        expect(one.user).toMatchObject({email: first.email, name: first.name})

        expectSuccess(await admin.DELETE('/groups/{id}/users/{email}', {params: {path: {id: group.id, email: first.email}}}),
            200, 'Removed (group users)')
        expectFailure(await admin.GET('/groups/{id}/users/{email}', {params: {path: {id: group.id, email: first.email}}}),
            404, 'Not Found (user)')
        expectFailure(await admin.DELETE('/groups/{id}/users/{email}', {params: {path: {id: group.id, email: first.email}}}),
            404, 'Not Found (group users)')
        expectSuccess(await admin.DELETE('/groups/{id}/users', {
            params: {path: {id: group.id}},
            body: {emails: second.email},
        }), 200, 'Removed (group users)')
    })

    test('reports the users that do not exist', async({admin, groups, users}) => {
        const group = await groups.create()
        const user = await users.regular()
        const result = await admin.PUT('/groups/{id}/users', {
            params: {path: {id: group.id}},
            body: {emails: `${user.email},nobody-${randomString()}@test.com`},
        })
        expect(result.response.status).toBe(207)
        expect(result.data).toMatchObject({success: true, description: 'Not all of users added (group users)'})
    })

    test('does not remove the owner of a group', async({admin, groups}) => {
        const group = await groups.create()
        expectFailure(await admin.DELETE('/groups/{id}/users/{email}', {
            params: {path: {id: group.id, email: 'administrator@fakedomain.com'}},
        }), 403, 'Forbidden (group users)')
    })

    test('answers 404 for users of an unknown group', async({admin}) => {
        const id = `group-${randomString()}`
        expectFailure(await admin.GET('/groups/{id}/users', {params: {path: {id}}}), 404, 'Not Found (group)')
        expectFailure(await admin.GET('/groups/{id}/users/{email}', {params: {path: {id, email: 'a@b.c'}}}), 404, 'Not Found (group)')
    })

    test('a moderator may edit the group', async({admin, users, groups}) => {
        const moderator = await users.service()
        const group = await groups.create()
        expectSuccess(await admin.PUT('/groups/{id}/users/{email}', {params: {path: {id: group.id, email: moderator.email}}}))
        expectFailure(await moderator.api.PUT('/groups/{id}', {params: {path: {id: group.id}}, body: {name: 'by-moderator'}}),
            403, 'Forbidden (unauthorized admin/owner/moderator)')

        const added = expectSuccess(await admin.PUT('/groups/{id}/moderators/{email}', {
            params: {path: {id: group.id, email: moderator.email}},
        }), 200, 'Added (moderator)')
        expect(added.group?.moderators).toEqual([moderator.email])
        expectSuccess(await admin.PUT('/groups/{id}/moderators/{email}', {params: {path: {id: group.id, email: moderator.email}}}),
            200, 'Unchanged (moderator)')
        expectSuccess(await moderator.api.PUT('/groups/{id}', {params: {path: {id: group.id}}, body: {name: `${group.name}-m`}}),
            200, 'Updated (group)')

        const removed = expectSuccess(await admin.DELETE('/groups/{id}/moderators/{email}', {
            params: {path: {id: group.id, email: moderator.email}},
        }), 200, 'Removed (moderator)')
        expect(removed.group?.moderators).toEqual([])
        expectSuccess(await admin.DELETE('/groups/{id}/moderators/{email}', {params: {path: {id: group.id, email: moderator.email}}}),
            200, 'Unchanged (moderator)')
    })

    test('moderators of an unknown group answer 404, members may not appoint them', async({admin, users, groups}) => {
        const id = `group-${randomString()}`
        expectFailure(await admin.PUT('/groups/{id}/moderators/{email}', {params: {path: {id, email: 'a@b.c'}}}), 404, 'Not Found (group)')
        expectFailure(await admin.DELETE('/groups/{id}/moderators/{email}', {params: {path: {id, email: 'a@b.c'}}}), 404, 'Not Found (group)')

        const member = await users.service()
        const group = await groups.create()
        expectSuccess(await admin.PUT('/groups/{id}/users/{email}', {params: {path: {id: group.id, email: member.email}}}))
        expectFailure(await member.api.PUT('/groups/{id}/moderators/{email}', {params: {path: {id: group.id, email: member.email}}}),
            403, 'Forbidden (unauthorized admin/owner/moderator)')
        expectFailure(await member.api.DELETE('/groups/{id}/moderators/{email}', {params: {path: {id: group.id, email: member.email}}}),
            403, 'Forbidden (unauthorized admin/owner/moderator)')
    })
})
