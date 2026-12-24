import {beforeEach, describe, expect, it, vi} from 'vitest'

const ldap = vi.hoisted(() => ({
    instances: [] as any[],
    users: [] as any[],
    groups: [] as any[],
    passwords: {} as Record<string, string>
}))

vi.mock('ldapts', async(importOriginal) => {
    const actual: any = await importOriginal()
    class Client {
        bind = vi.fn(async(dn: string, password: string) => {
            if (dn in ldap.passwords && ldap.passwords[dn] !== password) {
                throw new actual.InvalidCredentialsError('bad password')
            }
        })
        search = vi.fn(async(base: string, options: any) => ({
            searchEntries: String(options.filter).includes('member=') ? ldap.groups : ldap.users
        }))
        unbind = vi.fn(async() => {})
        constructor(public options: any) { ldap.instances.push(this) }
    }
    return {...actual, Client}
})

const ldaputil = await import('../../../lib/util/ldaputil.js')

const options = {
    url: 'ldap://ldap.test',
    timeout: 1000,
    bind: {dn: 'cn=admin,dc=test', credentials: 'admin'},
    search: {dn: 'ou=people,dc=test', scope: 'sub' as const, objectClass: 'person', field: 'uid', filter: '(active=TRUE)'}
}

beforeEach(() => {
    ldap.instances.length = 0
    ldap.users = [{dn: 'uid=alice,ou=people,dc=test', uid: 'alice', mail: 'alice@test'}]
    ldap.groups = [{dn: 'cn=admins,ou=groups,dc=test'}]
    ldap.passwords = {'cn=admin,dc=test': 'admin', 'uid=alice,ou=people,dc=test': 'secret'}
})

describe('ldaputil.login', () => {
    it('binds as the service account, finds the user, binds as the user and reads groups', async() => {
        const user = await ldaputil.login(options, 'alice', 'secret')

        expect(user).toMatchObject({dn: 'uid=alice,ou=people,dc=test', mail: 'alice@test', memberOf: ['cn=admins,ou=groups,dc=test']})
        const client = ldap.instances[0]
        expect(client.bind.mock.calls).toEqual([['cn=admin,dc=test', 'admin'], ['uid=alice,ou=people,dc=test', 'secret']])
        const [base, query] = client.search.mock.calls[0]
        expect(base).toBe('ou=people,dc=test')
        expect(String(query.filter)).toBe('(&(objectClass=person)(uid=alice)(active=TRUE))')
        expect(client.search.mock.calls[1][0]).toBe('dc=test')
        expect(client.unbind).toHaveBeenCalled()
    })

    it('escapes the user name in the filter', async() => {
        await ldaputil.login(options, 'a*)(uid=*', 'secret').catch(() => {})
        expect(String(ldap.instances[0].search.mock.calls[0][1].filter)).toContain('(uid=a\\2a\\29\\28uid=\\2a)')
    })

    it('rejects a wrong password with InvalidCredentialsError', async() => {
        await expect(ldaputil.login(options, 'alice', 'wrong')).rejects.toBeInstanceOf(ldaputil.InvalidCredentialsError)
        expect(ldap.instances[0].unbind).toHaveBeenCalled()
    })

    it('rejects an unknown user with InvalidCredentialsError', async() => {
        ldap.users = []
        await expect(ldaputil.login(options, 'bob', 'secret')).rejects.toMatchObject({name: 'InvalidCredentialsError', user: 'bob'})
    })

    it('keeps the memberOf attribute of the entry when no group lists the user', async() => {
        ldap.groups = []
        ldap.users = [{dn: 'uid=alice,ou=people,dc=test', uid: 'alice', memberOf: 'cn=qa,ou=groups,dc=test'}]
        const user = await ldaputil.login(options, 'alice', 'secret')
        expect(user.memberOf).toBe('cn=qa,ou=groups,dc=test')
    })
})

describe('ldaputil.email and determinePrivilege', () => {
    it('makes up an e-mail from uid when the entry has none', () => {
        expect(ldaputil.email({dn: 'uid=bob,dc=test', uid: ['b', 'bob']})).toBe('bob@ldap.ru')
    })

    it('maps a group CN to a privilege', () => {
        expect(ldaputil.determinePrivilege({memberOf: ['cn=Admins,dc=test']}, {admins: 'admin'})).toBe('admin')
        expect(ldaputil.determinePrivilege({memberOf: ['cn=dev,dc=test']}, {admins: 'admin'})).toBe('user')
    })
})
