import type {AuthWebOptions} from './types.js'
import {isRecord} from '../../util/validation.js'
import { Strategy as SamlStrategy } from '@node-saml/passport-saml'
import bodyParser from 'body-parser'
import express from 'express'
import fs from 'fs'
import http from 'http'
import passport from 'passport'
import dbapi from '../../db/api.js'
import db from '../../db/index.js'
import { ONE_DAY } from '../../util/apiutil.js'
import * as jwtutil from '../../util/jwtutil.js'
import logger from '../../util/logger.js'
import * as urlutil from '../../util/urlutil.js'
import rateLimitConfig from '../ratelimit/index.js'
class CompatibleSamlStrategy extends SamlStrategy {
    authenticate(req: express.Request | Parameters<SamlStrategy['authenticate']>[0],
        options: Parameters<SamlStrategy['authenticate']>[1] = {}) {
        // The library uses request fields shared by Express 4 and 5. Its bundled
        // declarations require Express 4's app methods even though none are called.
        return Reflect.apply(super.authenticate, this, [req, options])
    }
}

const log = logger.createLogger('auth-saml2')

// passport-saml 5 requires idpCert and callbackUrl, and checks the response
// and assertion signatures unless told otherwise
export const samlConfig = function(saml: { entryPoint: string; issuer: string; callbackUrl: string; certPath: fs.PathOrFileDescriptor; wantAssertionsSigned?: boolean; wantAuthnResponseSigned?: boolean; audience?: string | boolean }) {
    const config: ConstructorParameters<typeof SamlStrategy>[0] = {
        entryPoint: saml.entryPoint,
        issuer: saml.issuer,
        callbackUrl: saml.callbackUrl,
        idpCert: fs.readFileSync(saml.certPath).toString(),
        wantAssertionsSigned: saml.wantAssertionsSigned ?? true,
        wantAuthnResponseSigned: saml.wantAuthnResponseSigned ?? true
    }
    if (saml.audience === true) {
        throw new Error('SAML audience must be a string or false')
    }
    if (saml.audience !== undefined) {
        config.audience = saml.audience
    }
    return config
}

export const createApp = function(options: AuthWebOptions & {saml: Parameters<typeof samlConfig>[0]}) {
    let app = express()

    app.use(function(req, res, next) {
        res.setHeader('X-devicehub-unit', 'auth-saml2')
        next()
    })
    app.set('strict routing', true)
    app.set('case sensitive routing', true)
    app.use(bodyParser.urlencoded({extended: false}))
    app.use(rateLimitConfig)
    app.get('/auth/contact', function(req, res) {
        dbapi.getRootGroup().then(function(group) {
            res.status(200)
                .json({
                    success: true,
                    contact: group?.owner
                })
        })
            .catch(function(err) {
                log.error('Unexpected error', err.stack)
                res.status(500)
                    .json({
                        success: false,
                        error: 'ServerError'
                    })
            })
    })
    app.get('/auth/docs', function(req, res) {
        res.status(200)
            .json({
                success: true,
                docsUrl: options.docsUrl
            })
    })
    let verify = function(profile: unknown, done: (error: Error | null, user?: Record<string, unknown>) => void) {
        if (!isRecord(profile)) {return done(new Error('Invalid SAML profile'))}
        return done(null, profile)
    }
    let mySamlStrategy = new CompatibleSamlStrategy(samlConfig(options.saml), verify, verify)
    app.get('/auth/saml/metadata', function(req, res) {
        res.type('application/xml')
        res.send((mySamlStrategy.generateServiceProviderMetadata(null)))
    })
    // passport-saml carries Express 4 declarations; the app uses Express 5 types.
    passport.use(mySamlStrategy)
    app.use(passport.initialize())
    // Every route below starts or completes a login: plain requests such as /auth/docs go above
    app.use(passport.authenticate('saml', {
        failureRedirect: '/auth/saml/',
        session: false
    }))
    app.post('/auth/saml/callback', function(req, res) {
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
            log.warn('Missing email in profile', req.user)
            res.redirect('/auth/saml/')
        }
    })
    return app
}

export default (async function(options: Parameters<typeof createApp>[0] & {port: number; ssid: string; secret: string; appUrl: string; docsUrl?: string; supportUrl?: string}) {
    await db.connect()

    const server = http.createServer(createApp(options))
    server.listen(options.port)
    log.info('Listening on port %d', options.port)
})
