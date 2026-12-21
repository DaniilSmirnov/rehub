import url from 'node:url'
import openid from 'openid-client'
import cookieParser from 'cookie-parser'
import bodyParser from 'body-parser'
import logger from '../../util/logger.js'
import * as jwtutil from '../../util/jwtutil.js'
import {type AuthStrategy, createAuthApp, startAuthServer, strategyRouter} from './common.js'

const CALLBACK_PATH = '/auth/openid/callback'

export function openidStrategy(options: any): AuthStrategy {
    const log = logger.createLogger('auth-openid')
    const router = strategyRouter()
    const redirectUri = String(options.appUrl).replace(/\/+$/, '') + CALLBACK_PATH

    let client: any
    function tryConnect(times: number, delay: number) {
        openid.Issuer.discover(options.openid.identifierUrl).then((issuer: any) => {
            client = new issuer.Client({
                client_id: options.openid.clientId,
                client_secret: options.openid.clientSecret,
                redirect_uris: [redirectUri],
                response_types: ['code'],
                state: Math.random().toString()
            })
        }).catch((err: any) => {
            if (/outgoing request timed out/.test(err.message) && times > 1) {
                setTimeout(() => {
                    log.info('Retrying connect to openid-client')
                    tryConnect(times - 1, delay)
                }, delay)
                return
            }

            log.error('Couldn\'t discover: %s', err?.stack)
            process.exit(1)
        })
    }
    log.info('Connecting to openid-client')
    tryConnect(3, 500)

    router.use('/auth/openid', cookieParser(), bodyParser.urlencoded({extended: false}))

    const callbackHandler = (req: any, res: any) => {
        log.setLocalIdentifier(req.ip ?? '')
        const nonce = req.cookies['openid-nonce']
        if (!nonce) {
            log.error('Auth failed! Missed nonce')
            res.send('Missed openid-nonce')
            return
        }
        const params = client.callbackParams(req)
        client.callback(redirectUri, params, {nonce}).then((tokenSet: any) => {
            const claims = tokenSet.claims()
            const token = jwtutil.encode({
                payload: {
                    email: claims.email,
                    name: claims.username || claims.name
                },
                secret: options.secret
            })
            log.info('Authenticated "%s"', claims.email)
            res.redirect(url.format({
                pathname: '/',
                query: {jwt: token}
            }))
        }).catch((err: any) => {
            log.error('OpenID callback failed: %s', err?.message)
            res.redirect('/auth/openid/')
        })
    }
    router.post(CALLBACK_PATH, callbackHandler)
    router.get(CALLBACK_PATH, callbackHandler)
    router.get('/auth/openid/*', (_req, res) => {
        const nonce = openid.generators.nonce()
        // The nonce goes in an httpOnly cookie, checked on the callback
        const authorizationUrl = client.authorizationUrl({
            scope: 'openid ' + options.openid.scopes,
            response_mode: 'form_post',
            nonce
        })
        res.cookie('openid-nonce', nonce, {
            httpOnly: true,
            sameSite: 'none',
            secure: true
        })
        res.redirect(authorizationUrl)
    })
    return {name: 'openid', label: 'OpenID Connect', loginPath: '/auth/openid/', router}
}

export const createApp = (options: any) =>
    createAuthApp({...options, unitName: 'auth-openid', strategies: [openidStrategy(options)]})

export default (options: any) =>
    startAuthServer({...options, unitName: 'auth-openid', strategies: [openidStrategy(options)]})
