import bodyParser from 'body-parser'
import logger from '../../util/logger.js'
import * as requtil from '../../util/requtil.js'
import * as ldaputil from '../../util/ldaputil.js'
import * as jwtutil from '../../util/jwtutil.js'
import {reactFrontend} from '../../util/pathutil.js'
import apiutil, {ONE_DAY} from '../../util/apiutil.js'
import {loginRateLimit} from '../ratelimit/login.js'
import {type AuthStrategy, createAuthApp, startAuthServer, strategyRouter} from './common.js'
import type {AuthWebOptions} from './types.js'
import {errorStack} from '../../util/validation.js'

export interface LdapAuthOptions extends AuthWebOptions {
    ldap: ldaputil.LdapOptions & {
        privilegeMapping?: Record<string, string>
        username: {field: string}
    }
}

const ALLOWED_LDAP_PRIVILEGES = [apiutil.ADMIN, apiutil.USER]

export function ldapStrategy(options: LdapAuthOptions): AuthStrategy {
    const log = logger.createLogger('auth-ldap')

    if (options.ldap.privilegeMapping) {
        const mapping = options.ldap.privilegeMapping
        for (const key in mapping) {
            if (!ALLOWED_LDAP_PRIVILEGES.includes(mapping[key])) {
                log.fatal(`Unknown privilege in --ldap-privilege-mapping: { ${key}: ${mapping[key]} }`)
                process.exit(1)
            }

            mapping[key.toLowerCase()] = mapping[key]
        }
    }

    const router = strategyRouter()
    router.get('/auth/ldap/*', (_req, res) => {
        res.sendFile(reactFrontend('dist/auth/auth-ldap.html'))
    })
    router.post('/auth/api/v1/ldap', bodyParser.json(), loginRateLimit, async function(req, res) {
        const log = logger.createLogger('auth-ldap')
        log.setLocalIdentifier(req.ip ?? '')
        if (req.accepts(['json']) !== 'json') {
            res.sendStatus(406)
            return
        }

        try {
            requtil.validateBody(req.body, {username: [requtil.notEmpty], password: [requtil.notEmpty]})
            const user = await ldaputil.login(options.ldap, req.body.username, req.body.password)
            const userEmail = ldaputil.email(user)
            const privilege = ldaputil.determinePrivilege(user, options.ldap.privilegeMapping, userEmail)

            const username = user[options.ldap.username.field]
            const usernameValue: unknown = Array.isArray(username) ? username[0] : username

            log.info('Authenticated "%s" with privilege "%s"', userEmail, privilege)

            const token = jwtutil.encode({
                payload: {
                    email: userEmail,
                    name: typeof usernameValue === 'string' ? usernameValue : String(usernameValue ?? userEmail),
                    privilege: privilege
                },
                secret: options.secret,
                header: {
                    exp: Date.now() + ONE_DAY
                }
            })

            res.status(200)
                .json({
                    success: true,
                    jwt: token,
                    redirect: options.appUrl
                })
        }
        catch (err: unknown) {
            if (err instanceof requtil.ValidationError) {
                res.status(400)
                    .json({
                        success: false,
                        error: 'ValidationError',
                        validationErrors: err.errors
                    })
            }
            else if (err instanceof ldaputil.InvalidCredentialsError) {
                log.warn('Authentication failure for "%s"', err.user)
                res.status(400)
                    .json({
                        success: false,
                        error: 'InvalidCredentialsError'
                    })
            }
            else {
                log.error('Unexpected error %s', errorStack(err))
                res.status(500)
                    .json({
                        success: false,
                        error: 'ServerError'
                    })
            }
        }
    })
    return {name: 'ldap', label: 'LDAP', loginPath: '/auth/ldap/', router}
}

export const createApp = (options: LdapAuthOptions) =>
    createAuthApp({...options, unitName: 'auth-ldap', strategies: [ldapStrategy(options)]})

export default (options: LdapAuthOptions & {port: number}) =>
    startAuthServer({...options, unitName: 'auth-ldap', strategies: [ldapStrategy(options)]})
