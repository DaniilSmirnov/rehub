import {errorMessage as formatCaughtError} from '../../util/validation.js'
import bodyParser from 'body-parser'
import express from 'express'
import { initialize as expressInitialize } from 'express-openapi'
import { Express } from 'express-serve-static-core'
import _ from 'lodash'
import path from 'path'
import db from '../../db/index.js'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import srv from '../../util/srv.js'
import { DealerSocket } from '../../util/zmqsocket.js'
import { AppTransport } from '../../wire/app-transport.js'
import { TransactionManager } from '../../wire/transmanager.js'
import rateLimitConfig from '../ratelimit/index.js'
import { auth } from './auth.js'
import { accessTokenAuth } from './helpers/securityHandlers.js'

const basePath = '/api/v1'
const expressOpenapiUse = (app: Express, handler: express.RequestHandler) => (['get', 'post', 'put', 'delete', 'patch', 'options', 'head'] as const).forEach(method => {
    const appMethod = app[method].bind(app)
    Reflect.set(app, method, (path: string, ...handlers: express.RequestHandler[]) => {
        if (typeof path === 'string' && path.startsWith(basePath)) {
            const lastHandler = handlers.pop()
            if (lastHandler) {handlers.push(handler, lastHandler)}
        }
        return appMethod(path, ...handlers)
    })
})

export default (async function(options: {endpoints: {proxy: string[]}; secret: string; authUrl?: string; port: number; ssid: string; storageUrl: string}) {
    const log = logger.createLogger('api')
    const app = express()
    app.use(function(req, res, next) {
        res.setHeader('X-devicehub-unit', 'api')
        next()
    })
    try {
        const Sentry = await import('@sentry/node')

        Sentry.setupExpressErrorHandler(app)
        app.get('/debug-sentry', function mainHandler(_req, _res) {
            Sentry.startSpan({
                op: 'test',
                name: 'My First Test Span',
            }, () => {
                try {
                    throw new Error('Span error.')
                }
                catch (e: unknown) {
                    Sentry.captureException(e)
                }
            })
            throw new Error('My first Sentry error!')
        })
    }
    catch {
        log.error('Could not add sentry error handler')
    }

    const dealer = new DealerSocket({probeRouter: true})
    try {
        await Promise.all(options.endpoints.proxy.map((endpoint) =>
            srv.resolve(endpoint).then((records) =>
                srv.attempt(records, (record) => {
                    log.info('Sending commands to proxy "%s"', record.url)
                    dealer.connect(record.url)
                    return Promise.resolve(true)
                })
            )
        ))
    }
    catch (err: unknown) {
        log.fatal('Unable to connect to proxy endpoint: %s', (err && formatCaughtError(err)) || err)
        return lifecycle.fatal()
    }

    const transport = new AppTransport(dealer)
    const txmanager = new TransactionManager(transport)

    await db.connect({transport, txmanager, groupsScheduler: true})

    app.use(bodyParser.json())
    app.use(rateLimitConfig)

    app.use(auth({
        secret: options.secret,
        authUrl: options.authUrl
    }))

    expressOpenapiUse(app, (req, res, next) => { // todo: create a proper auth middleware

        req.options = _.merge(options, {
            transport: transport,
            txmanager: txmanager
        })
        if (req.path === '/api/v1/scheme') {
            next()
            return
        }
        accessTokenAuth(req)
            .then(() => {
                next()
            })
            .catch(err => {
                if (options.authUrl) {
                    res.status(303)
                    res.setHeader('Location', options.authUrl)
                }
                else {
                    res.status(err.status || 500)
                }
                res.json({message: err.message})
            })
    })

    // Swagger Express Config
    await expressInitialize({
        app,
        promiseMode: true,
        exposeApiDocs: true,
        apiDoc: path.resolve(import.meta.dirname, 'swagger', 'api_v1.yaml'),
        paths: path.resolve(import.meta.dirname, 'paths'),
        docsPath: '/scheme',
        errorMiddleware: function(err, req, res, next) { // only handles errors for /v3/*
            if (err instanceof Object) {
                return res.status(err.status || 500).json(err.errors || err.description || {message: 'Unhandled server error'})
            }
            next(err)
        }
    })

    lifecycle.observe(function() {
        try {
            transport.close()
        }
        catch (_err: unknown) {
            // No-op
        }
    })
    app.listen(options.port)
    log.info('Listening on port %d', options.port)
})
