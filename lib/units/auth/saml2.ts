import fs from 'fs'
import passport from 'passport'
import {Strategy as SamlStrategy} from '@node-saml/passport-saml'
import bodyParser from 'body-parser'
import logger from '../../util/logger.js'
import * as urlutil from '../../util/urlutil.js'
import * as jwtutil from '../../util/jwtutil.js'
import {ONE_DAY} from '../../util/apiutil.js'
import {type AuthStrategy, createAuthApp, startAuthServer, strategyRouter} from './common.js'
const log = logger.createLogger('auth-saml2')

// passport-saml 5 requires idpCert and callbackUrl, and checks the response
// and assertion signatures unless told otherwise
export const samlConfig = function(saml: any) {
    const config: Record<string, unknown> = {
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

export function saml2Strategy(options: any): AuthStrategy {
    const router = strategyRouter()
    const verify = (profile: any, done: (err: unknown, user?: any) => void) => done(null, profile)
    const samlStrategy = new (SamlStrategy as any)(samlConfig(options.saml), verify)
    router.get('/auth/saml/metadata', (_req, res) => {
        res.type('application/xml')
        res.send(samlStrategy.generateServiceProviderMetadata(null))
    })
    passport.use(samlStrategy as passport.Strategy)
    // Every other request under /auth/saml starts or completes a login
    router.use('/auth/saml', passport.initialize(), bodyParser.urlencoded({extended: false}), passport.authenticate('saml', {
        failureRedirect: '/auth/saml/',
        session: false
    }))
    router.post('/auth/saml/callback', (req: any, res) => {
        if (req.user.email) {
            res.redirect(urlutil.addParams(options.appUrl, {
                jwt: jwtutil.encode({
                    payload: {
                        email: req.user.email,
                        name: req.user.email.split('@', 1).join('')
                    },
                    secret: options.secret,
                    header: {
                        exp: Date.now() + ONE_DAY
                    }
                })
            }))
        }
        else {
            log.warn('Missing email in profile: %s', JSON.stringify(req.user))
            res.redirect('/auth/saml/')
        }
    })
    return {name: 'saml2', label: 'SAML', loginPath: '/auth/saml/', router, needsDb: true}
}

export const createApp = (options: any) =>
    createAuthApp({...options, unitName: 'auth-saml2', strategies: [saml2Strategy(options)]})

export default (options: any) =>
    startAuthServer({...options, unitName: 'auth-saml2', strategies: [saml2Strategy(options)]})
