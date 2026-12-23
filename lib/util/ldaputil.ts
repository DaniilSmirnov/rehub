import {isRecord, isStringArray} from './validation.js'
interface LdapUser extends Record<string, unknown> {
    dn: string
    memberOf?: string | string[]
    groups?: string | string[]
    mail?: string | string[]
    email?: string | string[]
    userPrincipalName?: string | string[]
    uid?: string | string[]
    cn?: string | string[]
}
function isLdapUser(value: unknown): value is LdapUser {
    return isRecord(value) && typeof value.dn === 'string' &&
        ['memberOf', 'groups', 'mail', 'email', 'userPrincipalName', 'uid', 'cn'].every(key =>
            value[key] === undefined || typeof value[key] === 'string' || isStringArray(value[key]))
}
import Promise from 'bluebird';
import ldap from 'ldapjs';
import util from 'util';
import apiutil from './apiutil.js';
import logger from './logger.js';
import { NamedError } from './named-error.js';

const log = logger.createLogger('util:ldaputil')

class InvalidCredentialsError extends NamedError {
    declare name: string
    declare user: string


    constructor(user: string) {
        super(util.format('Invalid credentials for user "%s"', user)
        )
        this.user = user
    }

}

export interface LdapLoginOptions {
    url: string
    timeout: number
    bind: {dn?: string; credentials?: string}
    search: {dn: string; scope: 'base' | 'one' | 'sub'; objectClass: string; field: string; filter?: string}
}
export const login = function(options: LdapLoginOptions, username: string, password: string) {
    function tryConnect() {
        let resolver = Promise.defer<ReturnType<typeof ldap.createClient>>()
        let client = ldap.createClient({
            url: options.url,
            timeout: options.timeout,
        })
        if (options.bind.dn) {
            client.bind(options.bind.dn, options.bind.credentials || '', function(err) {
                if (err) {
                    resolver.reject(err)
                }
                else {
                    resolver.resolve(client)
                }
            })
        }
        else {
            resolver.resolve(client)
        }
        return resolver.promise
    }
    function tryFind(client: ldap.Client) {
        let resolver = Promise.defer<{object: LdapUser}>()
        const filters: ldap.Filter[] = [
            new ldap.EqualityFilter({attribute: 'objectClass', value: options.search.objectClass}),
            new ldap.EqualityFilter({attribute: options.search.field, value: username})
        ]
        if (options.search.filter) {filters.push(ldap.parseFilter(options.search.filter))}
        const query: ldap.SearchOptions = {scope: options.search.scope, filter: new ldap.AndFilter({filters})}
        client.search(options.search.dn, query, function(err, search) {
            if (err) {
                return resolver.reject(err)
            }
            function entryListener(entry: unknown) {
                if (!isRecord(entry) || !isLdapUser(entry.object)) {
                    resolver.reject(new Error('Invalid LDAP user attributes'))
                    return
                }
                resolver.resolve({object: entry.object})
            }
            function endListener() {
                resolver.reject(new InvalidCredentialsError(username))
            }
            function errorListener(err: unknown) {
                resolver.reject(err)
            }
            search.on('searchEntry', entryListener)
            search.on('end', endListener)
            search.on('error', errorListener)
            resolver.promise.finally(function() {
                search.removeListener('searchEntry', entryListener)
                search.removeListener('end', endListener)
                search.removeListener('error', errorListener)
            })
        })
        return resolver.promise
    }
    function findUserGroups(client: ldap.Client, userDN: string) {
        return new Promise<string[]>((resolve) => {
            const groups: string[] = []

            try {
                const groupFilter = new ldap.OrFilter({
                    filters: [
                        new ldap.EqualityFilter({
                            attribute: 'member',
                            value: userDN
                        }),
                        new ldap.EqualityFilter({
                            attribute: 'uniqueMember',
                            value: userDN
                        })
                    ]
                })

                const rootDN = options.search.dn.split(',').reduce<string[]>((result, part) => {
                    if (part.toLowerCase().startsWith('dc=')) {
                        result.push(part)
                    }
                    return result
                }, []).join(',')

                const groupsSearchBase = rootDN || options.search.dn
                const groupQuery: ldap.SearchOptions = {
                    scope: 'sub',
                    filter: groupFilter
                }

                client.search(groupsSearchBase, groupQuery, function(err, search) {
                    if (err) {
                        resolve([])
                        return
                    }

                    search.on('searchEntry', (entry ) => groups.push('object' in entry && isRecord(entry.object) && typeof entry.object.dn === 'string' ? entry.object.dn : entry.pojo.objectName))
                    search.on('end', () => resolve(groups))
                    search.on('error', () => resolve(groups))
                })
            }
            catch (_err: unknown) {
                resolve(groups)
            }
        })
    }
    function tryBind(client: ldap.Client, entry: {object: LdapUser}) {
        return new Promise<LdapUser>(function(resolve, reject) {
            client.bind(entry.object.dn, password, async(err) => {
                if (err) {
                    reject(new InvalidCredentialsError(username))
                    return
                }

                try {
                    const groups = await findUserGroups(client, entry.object.dn)
                    resolve({...entry.object, memberOf: groups})
                }
                catch (_err: unknown) {
                    resolve(entry.object)
                }
            })
        })
    }
    return tryConnect().then((client) => tryFind(client)
        .then(function(entry) {
            return tryBind(client, entry)
        })
        .then(function(userWithGroups) {
            if (!userWithGroups.memberOf && userWithGroups.groups) {
                userWithGroups.memberOf = userWithGroups.groups
                delete userWithGroups.groups
            }
            return userWithGroups
        })
        .finally(function() {
            client.unbind()
        }))
}
export const email = function(user: LdapUser) {
    const userEmail = user.mail || user.email || user.userPrincipalName
    if (userEmail) {
        return Array.isArray(userEmail) ? userEmail[0] : userEmail
    }

    log.warn(
        'The LDAP user has no specified email. A new email has been made up, but this is not recommended behavior.'
    )

    // If an LDAP user does not have a mail, we try to make one up.
    // A unique email must be specified for all users.
    let username

    if (user.uid) {
        username = Array.isArray(user.uid) ? user.uid[user.uid.length - 1] : user.uid
    }
    else if (user.cn) {
        username = Array.isArray(user.cn) ? user.cn[user.cn.length - 1] : user.cn
    }
    else {
        const dnMatch = (user.dn || '').match(/cn=([^,]+)/i)
        username = dnMatch ? dnMatch[1] : Math.random().toString(20).substring(2, 8)
    }

    return `${username}@ldap.ru`
}

export const determinePrivilege = function(user: LdapUser, privilegeMapping: Record<string, unknown>, email = 'unknown') {
    if (!privilegeMapping || !Object.keys(privilegeMapping)?.length || !user.memberOf) {
        return apiutil.USER
    }

    const memberOf = Array.isArray(user.memberOf) ? user.memberOf : [user.memberOf]
    log.info('User "%s" is member of [ %s ]', email, memberOf.join(' , '))

    for (const dn of memberOf) {
        const cnMatch = dn.match(/cn=([^,]+)/i)
        const groupCN = cnMatch ? cnMatch[1].toLowerCase() : ''

        if (groupCN && typeof privilegeMapping[groupCN] === 'string') {
            log.info('User "%s" is member of "%s" - set privilege to "%s"', email, groupCN, privilegeMapping[groupCN])
            return privilegeMapping[groupCN]
        }
    }

    return apiutil.USER
}

export { InvalidCredentialsError };
