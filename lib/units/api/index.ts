import path from 'path'
import express from 'express'
import {initialize as expressInitialize} from 'express-openapi'
import _ from 'lodash'
import logger from '../../util/logger.js'
import {auth} from './auth.js'
import lifecycle from '../../util/lifecycle.js'
import srv from '../../util/srv.js'
import rateLimitConfig from '../ratelimit/index.js'
import bodyParser from 'body-parser'
import {accessTokenAuth} from './helpers/securityHandlers.js'
import {auditApiRequest} from './helpers/audit.js'
import db from '../../db/index.js'
import {DealerSocket} from '../../util/zmqsocket.js'
import {AppTransport} from '../../wire/app-transport.js'
import {TransactionManager} from '../../wire/transmanager.js'

const basePath = '/api/v1'
const expressOpenapiUse = (app: any, handler: express.RequestHandler) => (['get', 'post', 'put', 'delete', 'patch', 'options', 'head']).forEach(method => {
    const appMethod = app[method].bind(app)
    app[method] = (path: unknown, ...handlers: unknown[]) => {
        if (typeof path === 'string' && path.startsWith(basePath)) {
            handlers.push(handler, handlers.pop())
        }
        return appMethod(path, ...handlers)
    }
})

export interface ApiOptions {
    port: number
    ssid?: string
    secret: string
    authUrl?: string
    storageUrl?: string
    allowFakeDevices?: boolean
    endpoints: {
        proxy: string[]
    }
}

export default (async function(options: ApiOptions) {
    const log = logger.createLogger('api')
    const app = express()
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
                srv.attempt(records, (record: any) => {
                    log.info('Sending commands to proxy "%s"', record.url)
                    dealer.connect(record.url)
                    return Promise.resolve(true)
                })
            )
        ))
    }
    catch (err: any) {
        log.fatal('Unable to connect to proxy endpoint: %s', err?.message || err)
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
        (req as any).options = _.merge(options, {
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
            .catch((err: any) => {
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
        errorMiddleware: function(err: any, req: express.Request, res: express.Response, next: express.NextFunction) { // only handles errors for /v3/*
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
        catch {
            // No-op
        }
    })
    app.listen(options.port)
    log.info('Listening on port %s', options.port)
})
