import http from 'http'
import express from 'express'
import bodyParser from 'body-parser'
import basicAuth from 'basic-auth'
import logger from '../../util/logger.js'
import * as requtil from '../../util/requtil.js'
import * as jwtutil from '../../util/jwtutil.js'
import {reactFrontend} from '../../util/pathutil.js'
import lifecycle from '../../util/lifecycle.js'
import rateLimitConfig from '../ratelimit/index.js'
import {ONE_DAY} from '../../util/apiutil.js'
export const createApp = function(options: any) {
    const log = logger.createLogger('auth-mock')
    const app = express()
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
        if (user.name === options.mock.basicAuth.username &&
            user.pass === options.mock.basicAuth.password) {
            return next()
        }
        else {
            return unauthorized(res)
        }
    }
    app.use(function(req, res, next) {
        res.setHeader('X-devicehub-unit', 'auth-mock')
        next()
    })
    app.set('strict routing', true)
    app.set('case sensitive routing', true)
    app.use(bodyParser.json())
    app.use(rateLimitConfig)
    if (options.mock.useBasicAuth) {
        app.use(basicAuthMiddleware)
    }
    // A proxy may send the bare /auth path here instead of to the app unit
    app.get(['/', '/auth'], function(req, res) {
        res.redirect('/auth/mock/')
    })
    app.get('/auth/contact', function(req, res) {
        res.status(200)
            .json({
                success: true,
                contactUrl: options.supportUrl
            })
    })
    app.get('/auth/docs', function(req, res) {
        res.status(200)
            .json({
                success: true,
                docsUrl: options.docsUrl
            })
    })
    app.get('/', function(req, res) {
        res.redirect('/#/auth/mock/')
    })
    app.get('/auth/mock/*', (req, res) => {
        res.sendFile(reactFrontend('dist/auth/auth-mock.html'))
    })
    app.post('/auth/api/v1/mock', function(req, res) {
        log.setLocalIdentifier(req.ip ?? '')
        if (req.accepts(['json']) !== 'json') {
            res.sendStatus(406)
            return
        }
        try {
            requtil.validateBody(req.body, {name: [requtil.notEmpty], email: [requtil.isEmail]})
        }
        catch (err: any) {
            res.status(400)
                .json({
                    success: false,
                    error: 'ValidationError',
                    validationErrors: err.errors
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
    return app
}
export default (function(options: any) {
    const log = logger.createLogger('auth-mock')
    const server = http.createServer(createApp(options))
    lifecycle.observe(function() {
        log.info('Waiting for client connections to end')
        return new Promise<void>(resolve => server.close(() => resolve()))
    })
    server.listen(options.port)
    log.info('Listening on port %s', String(options.port))
})
