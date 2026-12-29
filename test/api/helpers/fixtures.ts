import {test as base, expect} from '@playwright/test'
import {expectSuccess} from './checks.ts'
import {apiClient, type Api} from './client.ts'
import {adminToken, SERVICE_USER_SECRET} from './env.ts'
import type {Schemas} from './types.ts'

export {expect}

/** The model of the five devices the stack generates for the suites */
export const FAKE_MODEL = 'fake-device-type'
export const FAKE_DEVICES = 5

export const randomString = (size = 10) => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
    return Array.from({length: size}, () => chars[Math.floor(Math.random() * chars.length)]).join('')
}

export interface TestUser {
    email: string
    name: string
    privilege: 'admin' | 'user'
    /** Service users only: their access token (a JWT) */
    token: string
    /** A client acting as this user */
    api: Api
}

export type Group = Schemas['Group'] & {id: string; name: string}
export type GroupPayload = Schemas['GroupPayload']
export type Team = Schemas['Team'] & {id: string}

interface Users {
    /** A service user, created by the admin with an access token; deleted after the test */
    service(options?: {admin?: boolean}): Promise<TestUser>
    /** A user created by the admin without a token; deleted after the test */
    regular(): Promise<Pick<TestUser, 'email' | 'name' | 'privilege'>>
    /** Deletes this user after the test too */
    track(email: string): void
    random(): {email: string; name: string}
}

interface Groups {
    /** A group made by `api` (the admin by default); deleted after the test */
    create(payload?: GroupPayload, api?: Api): Promise<Group>
    track(id: string): void
}

interface Teams {
    create(payload?: Schemas['TeamPayload']): Promise<Team>
    track(id: string): void
}

interface FakeDevices {
    /** Devices made by GET /devices/fake (model fake-device); deleted after the test */
    create(number?: number): Promise<string[]>
}

interface Fixtures {
    users: Users
    groups: Groups
    teams: Teams
    fakeDevices: FakeDevices
    /** Serials of the five generated fake devices, sorted */
    devicesSerial: string[]
    firstDeviceSerial: string
    commonGroupId: string
}

interface WorkerFixtures {
    /** The administrator (STF_ADMIN_EMAIL) */
    admin: Api
    /** No credentials at all */
    anonymous: Api
    /** A bearer token that is neither a JWT nor a token id */
    badToken: Api
    /** A client for any token */
    clientFor: (token: string) => Api
}

export const test = base.extend<Fixtures, WorkerFixtures>({
    // Playwright reads the fixtures a fixture needs from its first parameter: it must be a pattern
    /* eslint-disable no-empty-pattern */
    admin: [async({}, use) => use(apiClient(adminToken())), {scope: 'worker'}],
    anonymous: [async({}, use) => use(apiClient()), {scope: 'worker'}],
    badToken: [async({}, use) => use(apiClient('bad_token')), {scope: 'worker'}],
    clientFor: [async({}, use) => use(token => apiClient(token)), {scope: 'worker'}],
    /* eslint-enable no-empty-pattern */

    users: async({admin, clientFor}, use) => {
        const created: string[] = []
        const random = () => ({email: `${randomString()}@test.com`, name: randomString()})
        await use({
            random,
            track: email => created.push(email),
            async service({admin: isAdmin = false} = {}) {
                const user = random()
                created.push(user.email)
                const body = expectSuccess(await admin.POST('/users/service/{email}', {
                    params: {
                        path: {email: user.email},
                        query: {name: user.name, admin: isAdmin, secret: SERVICE_USER_SECRET},
                    },
                }), 201, 'Created (service user)')
                const info = body.serviceUserInfo as {email?: string; token?: string}
                expect(info.email).toBe(user.email)
                expect(info.token).toBeTruthy()
                const token = info.token!
                return {...user, privilege: isAdmin ? 'admin' : 'user', token, api: clientFor(token)}
            },
            async regular() {
                const user = random()
                created.push(user.email)
                const body = expectSuccess(await admin.POST('/users/{email}', {
                    params: {path: {email: user.email}, query: {name: user.name}},
                }), 201, 'Created (user)')
                expect(body.user).toMatchObject({email: user.email, name: user.name, privilege: 'user'})
                return {...user, privilege: 'user' as const}
            },
        })
        for (const email of created.reverse()) {
            const {response} = await admin.DELETE('/users/{email}', {params: {path: {email}}})
            expect([200, 404], `delete user ${email}`).toContain(response.status)
        }
    },

    groups: async({admin}, use) => {
        const created: string[] = []
        await use({
            track: id => created.push(id),
            async create(payload = {}, api = admin) {
                const groupClass = payload.class ?? 'once'
                const body = expectSuccess(await api.POST('/groups', {
                    body: {name: `Group_${groupClass}-${randomString()}`, ...payload},
                }), 201, 'Created')
                const group = body.group as Group
                expect(group.class).toBe(groupClass)
                expect(group.state).toBe(payload.state ?? 'ready')
                created.push(group.id)
                return group
            },
        })
        for (const id of created.reverse()) {
            const {response} = await admin.DELETE('/groups/{id}', {params: {path: {id}}})
            expect([200, 404], `delete group ${id}`).toContain(response.status)
        }
    },

    teams: async({admin}, use) => {
        const created: string[] = []
        await use({
            track: id => created.push(id),
            async create(payload = {}) {
                const body = expectSuccess(await admin.POST('/team', {
                    body: {name: `team-${randomString()}`, ...payload},
                }), 200, 'Team info (created)')
                const team = body.team as Team
                created.push(team.id)
                return team
            },
        })
        for (const id of created.reverse()) {
            expectSuccess(await admin.DELETE('/team/{id}/delete', {params: {path: {id}}}), 200, 'Team deleted')
        }
    },

    fakeDevices: async({admin}, use) => {
        const created: string[] = []
        const serials = async() => {
            const body = expectSuccess(await admin.GET('/devices', {params: {query: {fields: 'serial'}}}))
            return body.devices.map(device => device.serial!)
        }
        await use({
            async create(number = 1) {
                const before = new Set(await serials())
                expectSuccess(await admin.GET('/devices/fake', {params: {query: {number}}}), 200, 'Fake devices generated')
                const made = (await serials()).filter(serial => !before.has(serial))
                expect(made).toHaveLength(number)
                created.push(...made)
                return made
            },
        })
        for (const serial of created) {
            const {response} = await admin.DELETE('/devices/{serial}', {params: {path: {serial}}})
            expect([200, 404], `delete device ${serial}`).toContain(response.status)
        }
    },

    devicesSerial: async({admin}, use) => {
        const body = expectSuccess(await admin.GET('/devices', {params: {query: {fields: 'serial,model'}}}),
            200, 'Devices Information')
        const serials = body.devices.filter(device => device.model === FAKE_MODEL).map(device => device.serial!)
        expect(serials).toHaveLength(FAKE_DEVICES)
        await use(serials.sort())
    },

    firstDeviceSerial: async({devicesSerial}, use) => use(devicesSerial[0]),

    commonGroupId: async({admin}, use) => {
        const body = expectSuccess(await admin.GET('/groups'))
        const common = body.groups?.find(group => group.name === 'Common')
        expect(common?.id).toBeTruthy()
        await use(common!.id!)
    },
})
