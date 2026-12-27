import {isRecord} from '../../util/validation.js'
import {errorMessage as formatCaughtError} from '../../util/validation.js'
import bodyParser from 'body-parser'
import express from 'express'
import { initialize as expressInitialize } from 'express-openapi'
import { Express } from 'express-serve-static-core'
import _ from 'lodash'
import path from 'path'
import GroupsScheduler from '../../db/handlers/group/scheduler.js'
import db from '../../db/index.js'
import { startOutboxRelay } from '../../db/outbox.js'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import srv from '../../util/srv.js'
import { DealerSocket } from '../../util/zmqsocket.js'
import { AppTransport } from '../../wire/app-transport.js'
import { TransactionManager } from '../../wire/transmanager.js'
import rateLimitConfig from '../ratelimit/index.js'
import { auth } from './auth.js'
import { accessTokenAuth } from './helpers/securityHandlers.js'
import { auditApiRequest } from './helpers/audit.js'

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

// The HTTP status an error carries (express-openapi and http-errors set one), or 500
const statusOf = (err: unknown): number =>
    isRecord(err) && typeof err.status === 'number' ? err.status : 500

export interface ApiOptions {
    endpoints: {proxy: string[]}
    secret: string
    authUrl?: string
    port: number
    ssid: string
    storageUrl?: string
    // GET /api/v1/devices/fake creates fake devices; test environments only
    allowFakeDevices?: boolean
}

export default (async function(options: ApiOptions) {
    const log = logger.createLogger('api')
    const app = express()
    // Token scopes match operation paths exactly; a route that answered /User/FullAccessTokens
    // as well would let a narrow token past them
    app.set('case sensitive routing', true)
    app.use(function(req, res, next) {
        res.setHeader('X-devicehub-unit', 'api')
        next()
    })
    try {
        const Sentry = await import('@sentry/node')

        Sentry.setupExpressErrorHandler(app)
    }
    catch {
        log.error('Could not add sentry error handler')
    }

    const dealer = new DealerSocket({probeRouter: true})
    try {
        await Promise.all(options.endpoints.proxy.map((endpoint: string) =>
            srv.resolve(endpoint).then((records) =>
                srv.attempt(records, (record: {url: string}) => {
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

    await db.connect()

    // The api replicas relay what committed writes queued in the outbox (one of them at a time,
    // in order) and run the group schedule (every replica, each due task once)
    const relay = startOutboxRelay({transport, txmanager})
    const scheduler = new GroupsScheduler()
    await scheduler.start()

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
                auditApiRequest(req, res)
                next()
            })
            .catch((err: unknown) => {
                if (options.authUrl) {
                    res.status(303)
                    res.setHeader('Location', options.authUrl)
                }
                else {
                    res.status(statusOf(err))
                }
                res.json({message: formatCaughtError(err)})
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
        errorMiddleware: function(err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) { // only handles errors for /v3/*
            if (isRecord(err)) {
                return res.status(statusOf(err)).json(err.errors || err.description || {message: 'Unhandled server error'})
            }
            next(err)
        }
    })

    lifecycle.observe(async function() {
        await Promise.all([relay.stop(), scheduler.stop()]).catch(() => undefined)
        try {
            void transport.close()
        }
        catch (_err: unknown) {
            // No-op
        }
    })
    app.listen(options.port)
    log.info('Listening on port %s', options.port)
})
