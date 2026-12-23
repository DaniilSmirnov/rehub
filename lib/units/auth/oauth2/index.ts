import passport from 'passport'
import logger from '../../../util/logger.js'
import * as urlutil from '../../../util/urlutil.js'
import * as jwtutil from '../../../util/jwtutil.js'
import Strategy from './strategy.js'
import {isEmailAllowed} from './email.js'
import {ONE_DAY} from '../../../util/apiutil.js'
import {type AuthStrategy, createAuthApp, startAuthServer, strategyRouter} from '../common.js'

const log = logger.createLogger('auth-oauth2')

export function oauth2Strategy(options: any): AuthStrategy {
    const router = strategyRouter()
    const verify = (_accessToken: string, _refreshToken: string, profile: any, done: (err: unknown, user?: any) => void) => {
        done(null, profile)
    }
    passport.use(new Strategy(options.oauth, verify) as unknown as passport.Strategy)
    // Every request under /auth/oauth starts or completes a login
    router.use('/auth/oauth', passport.initialize(), passport.authenticate('oauth2', {
        failureRedirect: '/auth/oauth/',
        session: false
    }))
    router.get('/auth/oauth/callback', (req: any, res) => {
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
            log.warn('Missing, unverified or disallowed email in profile: %s', JSON.stringify(user))
            res.status(403).send('This account is not allowed to sign in: its e-mail address is missing, ' +
                'unverified or outside the allowed domain.')
        }
    })
    return {name: 'oauth2', label: 'OAuth 2.0', loginPath: '/auth/oauth/', router, needsDb: true}
}

export const createApp = (options: any) =>
    createAuthApp({...options, unitName: 'auth-oauth2', strategies: [oauth2Strategy(options)]})

export default (options: any) =>
    startAuthServer({...options, unitName: 'auth-oauth2', strategies: [oauth2Strategy(options)]})
