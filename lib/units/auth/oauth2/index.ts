import passport from 'passport'
import type {StateStore, VerifyCallback} from 'passport-oauth2'
import logger from '../../../util/logger.js'
import * as urlutil from '../../../util/urlutil.js'
import * as jwtutil from '../../../util/jwtutil.js'
import Strategy from './strategy.js'
import {CookieStateStore} from './cookie-state.js'
import {isEmailAllowed} from './email.js'
import {ONE_DAY} from '../../../util/apiutil.js'
import {type AuthStrategy, createAuthApp, startAuthServer, strategyRouter} from '../common.js'
import type {AuthWebOptions} from '../types.js'
import type {OAuth2Profile} from './email.js'

const log = logger.createLogger('auth-oauth2')

export interface OAuth2AuthOptions extends AuthWebOptions {
    // Only e-mail addresses of this domain may sign in, when set
    domain?: string
    oauth: ConstructorParameters<typeof Strategy>[0]
}

export function oauth2Strategy(options: OAuth2AuthOptions): AuthStrategy {
    const router = strategyRouter()
    const verify = (_accessToken: string, _refreshToken: string, profile: unknown, done: VerifyCallback) => {
        done(null, profile as Express.User)
    }
    // state: true (the default) checks it through a cookie, as the unit has no session
    const {state, ...oauth} = options.oauth
    const store = state === false ? undefined
        : new CookieStateStore(!String(options.appUrl).startsWith('http:')) as unknown as StateStore
    passport.use(new Strategy({...oauth, ...(store && {store})}, verify) as unknown as passport.Strategy)
    // Every request under /auth/oauth starts or completes a login
    router.use('/auth/oauth', passport.initialize(), passport.authenticate('oauth2', {
        failureRedirect: '/auth/oauth/',
        session: false
    }))
    router.get('/auth/oauth/callback', (req, res) => {
        const user = req.user as OAuth2Profile | undefined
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
            log.warn('Missing, unverified or disallowed email in profile: %s', JSON.stringify(user))
            res.status(403).send('This account is not allowed to sign in: its e-mail address is missing, ' +
                'unverified or outside the allowed domain.')
        }
    })
    return {name: 'oauth2', label: 'OAuth 2.0', loginPath: '/auth/oauth/', router, needsDb: true}
}

export const createApp = (options: OAuth2AuthOptions) =>
    createAuthApp({...options, unitName: 'auth-oauth2', strategies: [oauth2Strategy(options)]})

export default (options: OAuth2AuthOptions & {port: number}) =>
    startAuthServer({...options, unitName: 'auth-oauth2', strategies: [oauth2Strategy(options)]})
