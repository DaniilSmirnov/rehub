import express from 'express'
import bodyParser from 'body-parser'
import basicAuth from 'basic-auth'
import crypto from 'node:crypto'
import logger from '../../util/logger.js'
import * as requtil from '../../util/requtil.js'
import * as jwtutil from '../../util/jwtutil.js'
import {reactFrontend} from '../../util/pathutil.js'
import {ONE_DAY} from '../../util/apiutil.js'
import {loginRateLimit} from '../ratelimit/login.js'
import {type AuthStrategy, createAuthApp, startAuthServer, strategyRouter} from './common.js'
import type {AuthWebOptions} from './types.js'

export interface MockAuthOptions extends AuthWebOptions {
    mock?: {
        useBasicAuth?: boolean
        basicAuth?: {
            username?: string
            password?: string
        }
    }
}

export function mockStrategy(options: MockAuthOptions): AuthStrategy {
    const log = logger.createLogger('auth-mock')
    const router = strategyRouter()
    // BasicAuth Middleware
    const basicAuthMiddleware = function(req: express.Request, res: express.Response, next: express.NextFunction) {
        function unauthorized(res: express.Response) {
            res.set('WWW-Authenticate', 'Basic realm=Authorization Required')
            return res.sendStatus(401)
        }
        const user = basicAuth(req)
        if (!user || !user.name || !user.pass) {
            return unauthorized(res)
        }
        // Compare in constant time, so the answer time does not give the password away
        const same = (given: string, expected?: string) => {
            const a = crypto.createHash('sha256').update(given).digest()
            const b = crypto.createHash('sha256').update(expected ?? '').digest()
            return crypto.timingSafeEqual(a, b) && expected !== undefined
        }
        const nameOk = same(user.name, options.mock?.basicAuth?.username)
        const passOk = same(user.pass, options.mock?.basicAuth?.password)
        if (nameOk && passOk) {
            return next()
        }
        else {
            return unauthorized(res)
        }
    }
    if (options.mock?.useBasicAuth) {
        router.use(['/auth/mock', '/auth/api/v1/mock'], loginRateLimit, basicAuthMiddleware)
    }
    router.get('/auth/mock/*', (_req, res) => {
        res.sendFile(reactFrontend('dist/auth/auth-mock.html'))
    })
    router.post('/auth/api/v1/mock', bodyParser.json(), function(req, res) {
        log.setLocalIdentifier(req.ip ?? '')
        if (req.accepts(['json']) !== 'json') {
            res.sendStatus(406)
            return
        }
        try {
            requtil.validateBody(req.body, {name: [requtil.notEmpty], email: [requtil.isEmail]})
        }
        catch (err: unknown) {
            res.status(400)
                .json({
                    success: false,
                    error: 'ValidationError',
                    validationErrors: err instanceof requtil.ValidationError ? err.errors : []
                })
            return
        }
        log.info('Authenticated "%s"', req.body.email)
        log.info('options.appUrl "%s"', options.appUrl)
        const token = jwtutil.encode({
            payload: {
                email: req.body.email,
                name: req.body.name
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
    })
    return {name: 'mock', label: 'Mock (no password)', loginPath: '/auth/mock/', router}
}

export const createApp = (options: MockAuthOptions) =>
    createAuthApp({...options, unitName: 'auth-mock', strategies: [mockStrategy(options)]})

export default (options: MockAuthOptions & {port: number}) =>
    startAuthServer({...options, unitName: 'auth-mock', strategies: [mockStrategy(options)]})
