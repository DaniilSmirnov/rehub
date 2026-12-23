import type {AuthWebOptions} from '../types.js'
import {isRecord} from '../../../util/validation.js'
import express from 'express'
import http from 'http'
import passport from 'passport'
import dbapi from '../../../db/api.js'
import db from '../../../db/index.js'
import { ONE_DAY } from '../../../util/apiutil.js'
import * as jwtutil from '../../../util/jwtutil.js'
import logger from '../../../util/logger.js'
import * as urlutil from '../../../util/urlutil.js'
import rateLimitConfig from '../../ratelimit/index.js'
import { isEmailAllowed } from './email.js'
import Strategy from './strategy.js'
const log = logger.createLogger('auth-oauth2')

export const createApp = function(options: AuthWebOptions & {oauth: ConstructorParameters<typeof Strategy>[0]; domain?: string}) {
    let app = express()

    app.set('strict routing', true)
    app.set('case sensitive routing', true)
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
    function verify(_accessToken: string, _refreshToken: string, profile: unknown, done: (error: Error | null, user?: object) => void) {
        if (!isRecord(profile)) {return done(new Error('Invalid OAuth profile'))}
        done(null, profile)
    }
    passport.use(new Strategy(options.oauth, verify))
    app.use(rateLimitConfig)
    app.use(passport.initialize())
    // Every route below starts or completes a login: plain requests such as /auth/docs go above
    app.use(passport.authenticate('oauth2', {
        failureRedirect: '/auth/oauth/',
        session: false
    }))
    app.get('/auth/oauth/callback', function(req, res) {
        const user = req.user
        if (isEmailAllowed(user, options.domain)) {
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
            log.warn('Missing, unverified or disallowed email in profile', user)
            res.render('rejected-email')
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
