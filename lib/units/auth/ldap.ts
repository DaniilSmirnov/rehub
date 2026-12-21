import express from 'express'
import bodyParser from 'body-parser'
import logger from '../../util/logger.js'
import * as requtil from '../../util/requtil.js'
import * as ldaputil from '../../util/ldaputil.js'
import * as jwtutil from '../../util/jwtutil.js'
import {reactFrontend} from '../../util/pathutil.js'
import apiutil, {ONE_DAY} from '../../util/apiutil.js'
import {type AuthStrategy, createAuthApp, startAuthServer, strategyRouter} from './common.js'

const ALLOWED_LDAP_PRIVILEGES = [apiutil.ADMIN, apiutil.USER]

export function ldapStrategy(options: any): AuthStrategy {
    const log = logger.createLogger('auth-ldap')

    if (options.ldap.privilegeMapping) {
        for (const key in options.ldap.privilegeMapping) {
            if (!ALLOWED_LDAP_PRIVILEGES.includes(options.ldap.privilegeMapping[key])) {
                log.fatal(`Unknown privilege in --ldap-privilege-mapping: { ${key}: ${options.ldap.privilegeMapping[key]} }`)
                process.exit(1)
            }

            options.ldap.privilegeMapping[key.toLowerCase()] = options.ldap.privilegeMapping[key]
        }
    }

    const router = strategyRouter()
    router.get('/auth/ldap/*', (_req, res) => {
        res.sendFile(reactFrontend('dist/auth/auth-ldap.html'))
    })
    router.post('/auth/api/v1/ldap', bodyParser.json(), async function(req, res) {
        const log = logger.createLogger('auth-ldap')
        log.setLocalIdentifier(req.ip ?? '')
        if (req.accepts(['json']) !== 'json') {
            res.sendStatus(406)
            return
        }

        try {
            requtil.validateBody(req.body, {username: [requtil.notEmpty], password: [requtil.notEmpty]})
            const user: any = await ldaputil.login(options.ldap, req.body.username, req.body.password)
            const userEmail = ldaputil.email(user)
            const privilege = ldaputil.determinePrivilege(user, options.ldap.privilegeMapping, userEmail)

            const username = user[options.ldap.username.field]
            const usernameValue = Array.isArray(username) ? username[0] : username

            log.info('Authenticated "%s" with privilege "%s"', userEmail, privilege)

            const token = jwtutil.encode({
                payload: {
                    email: userEmail,
                    name: usernameValue,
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
        catch (err: any) {
            if (err instanceof requtil.ValidationError) {
                res.status(400)
                    .json({
                        success: false,
                        error: 'ValidationError',
                        validationErrors: err.errors
                    })
            }
            else if (err instanceof ldaputil.InvalidCredentialsError) {
                log.warn('Authentication failure for "%s"', (err as any).user)
                res.status(400)
                    .json({
                        success: false,
                        error: 'InvalidCredentialsError'
                    })
            }
            else {
                log.error('Unexpected error %s', err?.stack)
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

export const createApp = (options: any) =>
    createAuthApp({...options, unitName: 'auth-ldap', strategies: [ldapStrategy(options)]})

export default (options: any) =>
    startAuthServer({...options, unitName: 'auth-ldap', strategies: [ldapStrategy(options)]})
