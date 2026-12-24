import {errorMessage as formatCaughtError} from './validation.js'
import {AndFilter, Client, EqualityFilter, FilterParser, InvalidCredentialsError as LdapInvalidCredentialsError, OrFilter} from 'ldapts'
import type {Entry, Filter} from 'ldapts'
import apiutil from './apiutil.js'
import logger from './logger.js'

const log = logger.createLogger('util:ldaputil')

export class InvalidCredentialsError extends Error {
    constructor(public user: string) {
        super(`Invalid credentials for user "${user}"`)
        this.name = 'InvalidCredentialsError'
    }
}

export interface LdapOptions {
    url: string
    timeout?: number
    bind: {
        dn?: string
        credentials?: string
    }
    search: {
        dn: string
        scope?: 'base' | 'one' | 'sub' | 'children' | 'subordinates'
        objectClass: string
        field: string
        filter?: string
    }
}

export type LdapUser = Omit<Entry, 'dn'> & {
    dn: string
    memberOf?: string | string[]
    [attribute: string]: unknown
}

// The domain part of a DN (dc=example,dc=com), where groups are searched
const rootDN = (dn: string) => dn.split(',')
    .filter(part => part.trim().toLowerCase().startsWith('dc='))
    .join(',')

const userFilter = (options: LdapOptions, username: string): Filter => {
    const filters: Filter[] = [
        new EqualityFilter({attribute: 'objectClass', value: options.search.objectClass}),
        new EqualityFilter({attribute: options.search.field, value: username})
    ]
    if (options.search.filter) {
        filters.push(FilterParser.parseString(options.search.filter))
    }
    return new AndFilter({filters})
}

const findUserGroups = async(client: Client, options: LdapOptions, userDN: string): Promise<string[]> => {
    try {
        const {searchEntries} = await client.search(rootDN(options.search.dn) || options.search.dn, {
            scope: 'sub',
            filter: new OrFilter({
                filters: [
                    new EqualityFilter({attribute: 'member', value: userDN}),
                    new EqualityFilter({attribute: 'uniqueMember', value: userDN})
                ]
            }),
            attributes: ['dn']
        })
        return searchEntries.map(entry => entry.dn)
    }
    catch (err: unknown) {
        log.warn('Unable to read the groups of "%s": %s', userDN, formatCaughtError(err))
        return []
    }
}

export const login = async(options: LdapOptions, username: string, password: string): Promise<LdapUser> => {
    const client = new Client({
        url: options.url,
        timeout: options.timeout,
        connectTimeout: options.timeout
    })
    try {
        if (options.bind.dn) {
            await client.bind(options.bind.dn, options.bind.credentials ?? '')
        }

        const {searchEntries} = await client.search(options.search.dn, {
            scope: options.search.scope,
            filter: userFilter(options, username)
        })
        const entry = searchEntries[0]
        if (!entry) {
            throw new InvalidCredentialsError(username)
        }

        // An empty password would be an anonymous bind, which most servers accept
        if (!password) {
            throw new InvalidCredentialsError(username)
        }
        try {
            await client.bind(entry.dn, password)
        }
        catch (err) {
            if (err instanceof LdapInvalidCredentialsError) {
                throw new InvalidCredentialsError(username)
            }
            throw err
        }

        const user: LdapUser = {...entry}
        const groups = await findUserGroups(client, options, entry.dn)
        if (groups.length) {
            user.memberOf = groups
        }
        else if (!user.memberOf && user.groups) {
            // Attribute values may come as Buffers; group DNs are text
            user.memberOf = (Array.isArray(user.groups) ? user.groups : [user.groups]).map(String)
            delete user.groups
        }
        return user
    }
    finally {
        await client.unbind().catch(() => {})
    }
}

const first = (value: unknown): string | undefined =>
    Array.isArray(value) ? value[value.length - 1] : (value as string | undefined)

export const email = (user: LdapUser): string => {
    const userEmail = first(user.mail) || first(user.email) || first(user.userPrincipalName)
    if (userEmail) {
        return userEmail
    }

    log.warn(
        'The LDAP user has no specified email. A new email has been made up, but this is not recommended behavior.'
    )

    // If an LDAP user does not have a mail, we try to make one up.
    // A unique email must be specified for all users.
    let username = first(user.uid) || first(user.cn)
    if (!username) {
        const dnMatch = (user.dn || '').match(/cn=([^,]+)/i)
        username = dnMatch ? dnMatch[1] : Math.random().toString(20).substring(2, 8)
    }

    return `${username}@ldap.ru`
}

export const determinePrivilege = (
    user: Pick<LdapUser, 'memberOf'>,
    privilegeMapping?: Record<string, string>,
    userEmail = 'unknown'
): string => {
    if (!privilegeMapping || !Object.keys(privilegeMapping).length || !user.memberOf) {
        return apiutil.USER
    }

    const memberOf = Array.isArray(user.memberOf) ? user.memberOf : [user.memberOf]
    log.info('User "%s" is member of [ %s ]', userEmail, memberOf.join(' , '))

    for (const dn of memberOf) {
        const cnMatch = dn.match(/cn=([^,]+)/i)
        const groupCN = cnMatch ? cnMatch[1].toLowerCase() : ''

        if (groupCN && privilegeMapping[groupCN]) {
            log.info('User "%s" is member of "%s" - set privilege to "%s"', userEmail, groupCN, privilegeMapping[groupCN])
            return privilegeMapping[groupCN]
        }
    }

    return apiutil.USER
}
