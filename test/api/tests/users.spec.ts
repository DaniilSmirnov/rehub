import {expectFailure, expectRejected, expectSuccess} from '../helpers/checks.ts'
import {ADMIN_EMAIL, ADMIN_NAME, SERVICE_USER_SECRET} from '../helpers/env.ts'
import {expect, randomString, test} from '../helpers/fixtures.ts'
import type {Schemas} from '../helpers/types.ts'

const DEFAULT_QUOTAS = {number: 10, duration: 1296000000, repetitions: 10}

test.describe('GET /users @smoke', () => {
    test('lists users', async({admin}) => {
        const body = expectSuccess(await admin.GET('/users'), 200, 'Users Information')
        expect(body.users.length).toBeGreaterThan(0)
        for (const field of ['email', 'name', 'privilege'] as const) {
            expect(body.users[0][field]).toBeTruthy()
        }
    })

    test('lists only the asked fields', async({admin}) => {
        const body = expectSuccess(await admin.GET('/users', {params: {query: {fields: 'email,privilege'}}}))
        for (const user of body.users) {
            expect(Object.keys(user).sort()).toEqual(['email', 'privilege'])
        }
    })

    test('shows other users only in part to a user who is not the root admin', async({users}) => {
        const user = await users.service()
        const body = expectSuccess(await user.api.GET('/users'))
        const admin = body.users.find(listed => listed.email === ADMIN_EMAIL)
        expect(Object.keys(admin ?? {}).sort()).toEqual(['email', 'groups', 'name', 'privilege'])
    })

    test('refuses a bad token', async({badToken}) => {
        expectRejected(await badToken.GET('/users'), 401)
    })
})

test.describe('GET /users/{email} @smoke', () => {
    test('returns a user', async({admin}) => {
        const body = expectSuccess(await admin.GET('/users/{email}', {params: {path: {email: ADMIN_EMAIL}}}),
            200, 'User Information')
        expect(body.user).toMatchObject({email: ADMIN_EMAIL, name: ADMIN_NAME, privilege: 'admin'})
    })

    test('returns only the asked fields', async({admin}) => {
        const body = expectSuccess(await admin.GET('/users/{email}', {
            params: {path: {email: ADMIN_EMAIL}, query: {fields: 'name'}},
        }))
        expect(body.user).toEqual({name: ADMIN_NAME})
    })

    test('answers 404 for an unknown user', async({admin}) => {
        expectFailure(await admin.GET('/users/{email}', {params: {path: {email: 'unexisting@eamil.ru'}}}),
            404, 'Not Found (user)')
    })

    test('refuses a bad token', async({badToken}) => {
        expectRejected(await badToken.GET('/users/{email}', {params: {path: {email: ADMIN_EMAIL}}}), 401)
    })
})

test.describe('User lifecycle', () => {
    test('creates a user with the default quotas and deletes it', async({admin, users, commonGroupId}) => {
        const user = users.random()
        users.track(user.email)
        const created = expectSuccess(await admin.POST('/users/{email}', {
            params: {path: {email: user.email}, query: {name: user.name}},
        }), 201, 'Created (user)')
        const published = created.user as Schemas['User'] & {createdAt: string}
        expect(published).toMatchObject({email: user.email, name: user.name, privilege: 'user'})
        expect(Math.abs(Date.parse(published.createdAt) - Date.now())).toBeLessThan(5000)
        expect(published.groups).toMatchObject({
            subscribed: [commonGroupId],
            lock: false,
            quotas: {
                allocated: {number: DEFAULT_QUOTAS.number, duration: DEFAULT_QUOTAS.duration},
                consumed: {number: 0, duration: 0},
                repetitions: DEFAULT_QUOTAS.repetitions,
            },
        })

        expectSuccess(await admin.DELETE('/users/{email}', {params: {path: {email: user.email}}}),
            200, 'Deleted (users)')
        expectFailure(await admin.GET('/users/{email}', {params: {path: {email: user.email}}}), 404)
    })

    test('refuses to create a user twice', async({admin, users}) => {
        const user = await users.regular()
        expectFailure(await admin.POST('/users/{email}', {
            params: {path: {email: user.email}, query: {name: user.name}},
        }), 400, 'Bad request (user already exists)')
    })

    test('answers 404 when deleting an unknown user', async({admin}) => {
        expectFailure(await admin.DELETE('/users/{email}', {params: {path: {email: 'nobody@test.com'}}}),
            404, 'Not Found (users)')
    })

    test('does not let the admin delete themselves', async({admin}) => {
        expectFailure(await admin.DELETE('/users/{email}', {params: {path: {email: ADMIN_EMAIL}}}),
            403, 'Forbidden (users)')
        expectSuccess(await admin.GET('/users/{email}', {params: {path: {email: ADMIN_EMAIL}}}))
    })

    test('deletes several users at once', async({admin, users}) => {
        const first = await users.regular()
        const second = await users.regular()
        expectSuccess(await admin.DELETE('/users', {body: {emails: `${first.email},${second.email}`}}),
            200, 'Deleted (users)')
        for (const email of [first.email, second.email]) {
            expectFailure(await admin.GET('/users/{email}', {params: {path: {email}}}), 404)
        }
        expectFailure(await admin.DELETE('/users', {body: {emails: 'nobody@test.com'}}), 404, 'Not Found (users)')
    })

    test('keeps group owners when groupOwner=false', async({admin, users, groups}) => {
        const owner = await users.service()
        await groups.create({}, owner.api)
        expectSuccess(await admin.DELETE('/users', {
            params: {query: {groupOwner: false}},
            body: {emails: owner.email},
        }), 200, 'Unchanged (users)')
        expectSuccess(await admin.GET('/users/{email}', {params: {path: {email: owner.email}}}))
    })

    test('deletes the groups a user owns along with them', async({admin, users, groups}) => {
        const owner = await users.service()
        const group = await groups.create({}, owner.api)
        expectSuccess(await admin.DELETE('/users', {
            params: {query: {groupOwner: true}},
            body: {emails: owner.email},
        }), 200, 'Deleted (users)')
        expectFailure(await admin.GET('/groups/{id}', {params: {path: {id: group.id}}}), 404, 'Not Found (group)')
    })
})

test.describe('Service users', () => {
    for (const isAdmin of [true, false]) {
        test(`creates a service user with admin=${isAdmin}`, async({admin, users}) => {
            const user = await users.service({admin: isAdmin})
            const body = expectSuccess(await admin.GET('/users/{email}', {params: {path: {email: user.email}}}),
                200, 'User Information')
            expect(body.user).toMatchObject({email: user.email, name: user.name, privilege: user.privilege})
        })

        test(`refuses a service user (admin=${isAdmin}) from a non-admin`, async({users}) => {
            const user = await users.service()
            const wanted = users.random()
            expectRejected(await user.api.POST('/users/service/{email}', {
                params: {
                    path: {email: wanted.email},
                    query: {name: wanted.name, admin: isAdmin, secret: SERVICE_USER_SECRET},
                },
            }), 403)
        })
    }

    test('refuses an email that is taken', async({admin, users}) => {
        const user = await users.regular()
        expectFailure(await admin.POST('/users/service/{email}', {
            params: {path: {email: user.email}, query: {name: user.name, secret: SERVICE_USER_SECRET}},
        }), 400, 'Bad request (user already exists)')
    })
})

test.describe('Admin privilege', () => {
    test('grants and revokes admin', async({admin, users}) => {
        const user = await users.service()
        const granted = expectSuccess(await admin.POST('/users/grantAdmin/{email}', {
            params: {path: {email: user.email}},
        }), 200, 'Grant admin for user')
        expect(granted.user).toMatchObject({email: user.email, privilege: 'admin'})
        expectSuccess(await user.api.GET('/teams'), 200, 'Teams Information')

        const revoked = expectSuccess(await admin.DELETE('/users/revokeAdmin/{email}', {
            params: {path: {email: user.email}},
        }), 200, 'Revoke admin for user')
        expect(revoked.user).toMatchObject({email: user.email, privilege: 'user'})
        expectRejected(await user.api.GET('/teams'), 403, 'Forbidden: privileged operation (admin)')
    })

    test('answers 404 for an unknown user', async({admin}) => {
        expectFailure(await admin.POST('/users/grantAdmin/{email}', {params: {path: {email: 'nobody@test.com'}}}),
            404, 'Not Found (user)')
        expectFailure(await admin.DELETE('/users/revokeAdmin/{email}', {params: {path: {email: 'nobody@test.com'}}}),
            404, 'Not Found (user)')
    })
})

test.describe('Group quotas', () => {
    test('updates the quotas of a user', async({admin, users}) => {
        const user = await users.regular()
        const quotas = {number: 3, duration: 3600000, repetitions: 2}
        const updated = expectSuccess(await admin.PUT('/users/{email}/groupsQuotas', {
            params: {path: {email: user.email}, query: quotas},
        }), 200, 'Updated (user quotas)')
        expect(updated.user).toMatchObject({
            groups: {quotas: {allocated: {number: 3, duration: 3600000}, repetitions: 2}},
        })
        expectSuccess(await admin.PUT('/users/{email}/groupsQuotas', {
            params: {path: {email: user.email}, query: quotas},
        }), 200, 'Unchanged (user quotas)')
    })

    test('refuses quotas below what the user already consumes', async({admin, users, groups}) => {
        const user = await users.service()
        await groups.create({}, user.api)
        expectFailure(await admin.PUT('/users/{email}/groupsQuotas', {
            params: {path: {email: user.email}, query: {number: 0}},
        }), 400, 'Bad Request (quotas must be >= actual consumed resources)')
    })

    test('answers 404 for an unknown user', async({admin}) => {
        expectFailure(await admin.PUT('/users/{email}/groupsQuotas', {
            params: {path: {email: 'nobody@test.com'}, query: {number: 1}},
        }), 404, 'Unknown user')
    })

    test('updates the default quotas of the calling admin', async({users}) => {
        // On a service admin: the defaults are stored on the caller
        const user = await users.service({admin: true})
        const updated = expectSuccess(await user.api.PUT('/users/groupsQuotas', {
            params: {query: {number: 4, duration: 7200000, repetitions: 3}},
        }), 200, 'Updated (user default quotas)')
        expect(updated.user).toMatchObject({
            groups: {quotas: {defaultGroupsNumber: 4, defaultGroupsDuration: 7200000, defaultGroupsRepetitions: 3}},
        })
        expectSuccess(await user.api.PUT('/users/groupsQuotas', {
            params: {query: {number: 4, duration: 7200000, repetitions: 3}},
        }), 200, 'Unchanged (user default quotas)')
    })

    test('refuses negative quotas', async({admin}) => {
        const result = await admin.PUT('/users/groupsQuotas', {params: {query: {number: -1}}})
        expect(result.response.status).toBe(400)
    })
})

test.describe('Alert message @smoke', () => {
    test('returns the alert message', async({admin}) => {
        const body = expectSuccess(await admin.GET('/users/alertMessage'), 200, 'Users Alert Message')
        expect(['True', 'False']).toContain(body.alertMessage?.activation)
        expect(['Information', 'Warning', 'Critical']).toContain(body.alertMessage?.level)
        expect(body.alertMessage?.data?.length).toBeGreaterThan(0)
    })

    test('returns only the asked fields', async({users}) => {
        const user = await users.service()
        const body = expectSuccess(await user.api.GET('/users/alertMessage', {params: {query: {fields: 'level'}}}))
        expect(Object.keys(body.alertMessage ?? {})).toEqual(['level'])
    })

    test('updates the alert message and restores it', async({admin}) => {
        const old = expectSuccess(await admin.GET('/users/alertMessage')).alertMessage!
        const wanted = {
            activation: old.activation === 'True' ? 'False' as const : 'True' as const,
            level: 'Warning' as const,
            data: `***Test run #${randomString()}***`,
        }
        try {
            const updated = expectSuccess(await admin.PUT('/users/alertMessage', {body: wanted}),
                200, 'Updated (users alert message)')
            expect(updated.alertMessage).toEqual(wanted)
            expectSuccess(await admin.PUT('/users/alertMessage', {body: wanted}),
                200, 'Unchanged (users alert message)')
        }
        finally {
            expectSuccess(await admin.PUT('/users/alertMessage', {body: old as typeof wanted}))
        }
    })

    test('refuses a bad token', async({badToken}) => {
        expectRejected(await badToken.GET('/users/alertMessage'), 401)
    })
})
