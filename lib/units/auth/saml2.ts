import fs from 'fs'
import type express from 'express'
import passport from 'passport'
import {Strategy as SamlStrategy} from '@node-saml/passport-saml'
import bodyParser from 'body-parser'
import logger from '../../util/logger.js'
import * as urlutil from '../../util/urlutil.js'
import * as jwtutil from '../../util/jwtutil.js'
import {ONE_DAY} from '../../util/apiutil.js'
import {isRecord} from '../../util/validation.js'
import {type AuthStrategy, createAuthApp, startAuthServer, strategyRouter} from './common.js'
import type {AuthWebOptions} from './types.js'
const log = logger.createLogger('auth-saml2')

class CompatibleSamlStrategy extends SamlStrategy {
    authenticate(req: express.Request | Parameters<SamlStrategy['authenticate']>[0],
        options: Parameters<SamlStrategy['authenticate']>[1] = {}) {
        // The library uses request fields shared by Express 4 and 5. Its bundled
        // declarations require Express 4's app methods even though none are called.
        return Reflect.apply(super.authenticate, this, [req, options])
    }
}

export interface SamlOptions {
    entryPoint: string
    issuer: string
    callbackUrl: string
    certPath: fs.PathOrFileDescriptor
    wantAssertionsSigned?: boolean
    wantAuthnResponseSigned?: boolean
    audience?: string | false
}

export interface Saml2AuthOptions extends AuthWebOptions {
    saml: SamlOptions
}

// passport-saml 5 requires idpCert and callbackUrl, and checks the response
// and assertion signatures unless told otherwise
export const samlConfig = function(saml: SamlOptions) {
    const config: ConstructorParameters<typeof SamlStrategy>[0] = {
        entryPoint: saml.entryPoint,
        issuer: saml.issuer,
        callbackUrl: saml.callbackUrl,
        idpCert: fs.readFileSync(saml.certPath).toString(),
        wantAssertionsSigned: saml.wantAssertionsSigned ?? true,
        wantAuthnResponseSigned: saml.wantAuthnResponseSigned ?? true
    }
    if (saml.audience) {
        config.audience = saml.audience
    }
    return config
}

export function saml2Strategy(options: Saml2AuthOptions): AuthStrategy {
    const router = strategyRouter()
    const verify = (profile: unknown, done: (error: Error | null, user?: Record<string, unknown>) => void) => {
        if (!isRecord(profile)) {
            return done(new Error('Invalid SAML profile'))
        }
        return done(null, profile)
    }
    const samlStrategy = new CompatibleSamlStrategy(samlConfig(options.saml), verify, verify)
    router.get('/auth/saml/metadata', (_req, res) => {
        res.type('application/xml')
        res.send(samlStrategy.generateServiceProviderMetadata(null))
    })
    passport.use(samlStrategy)
    // Every other request under /auth/saml starts or completes a login
    router.use('/auth/saml', passport.initialize(), bodyParser.urlencoded({extended: false}), passport.authenticate('saml', {
        failureRedirect: '/auth/saml/',
        session: false
    }))
    router.post('/auth/saml/callback', (req, res) => {
        const user: unknown = req.user
        if (isRecord(user) && typeof user.email === 'string' && user.email) {
            res.redirect(urlutil.addParams(options.appUrl, {
                jwt: jwtutil.encode({
                    payload: {
                        email: user.email,
                        name: user.email.split('@', 1).join('')
                    },
                    secret: options.secret,
                    header: {
                        exp: Date.now() + ONE_DAY
                    }
                })
            }))
        }
        else {
            log.warn('Missing email in profile: %s', JSON.stringify(user))
            res.redirect('/auth/saml/')
        }
    })
    return {name: 'saml2', label: 'SAML', loginPath: '/auth/saml/', router, needsDb: true}
}

export const createApp = (options: Saml2AuthOptions) =>
    createAuthApp({...options, unitName: 'auth-saml2', strategies: [saml2Strategy(options)]})

export default (options: Saml2AuthOptions & {port: number}) =>
    startAuthServer({...options, unitName: 'auth-saml2', strategies: [saml2Strategy(options)]})
