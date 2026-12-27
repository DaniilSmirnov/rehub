import bodyParser from 'body-parser'
import express from 'express'
import http from 'http'
import * as markdownServe from 'markdown-serve'
import serveStatic from 'serve-static'
import logger from '../../util/logger.js'
import { reactFrontend,root } from '../../util/pathutil.js'
import rateLimitConfig from '../ratelimit/index.js'
import {securityHeaders} from './security-headers.js'

export interface AppOptions {
    port: number
    secret?: string
    ssid?: string
    authUrl: string
    websocketUrl?: string
    userProfileUrl?: string
    additionalUrl?: string
    // Origins that may embed the app in a frame
    frameAncestors?: string[]
}

export default async(options: AppOptions) => {
    const log = logger.createLogger('app')
    const app = express()
    try {
        const Sentry = await import('@sentry/node')
        Sentry.setupExpressErrorHandler(app)
    }
    catch {
        log.error('Could not add sentry error handler')
    }
    app.use((req, res, next) => {
        res.setHeader('X-devicehub-unit', 'app')
        next()
    })
    app.use(securityHeaders({frameAncestors: options.frameAncestors}))
    const server = http.createServer(app)
    app.use('/static/wiki', markdownServe.middleware({
        rootDirectory: root('node_modules/@devicefarmer/stf-wiki'),
        view: 'docs'
    }))
    app.set('strict routing', true)
    app.set('case sensitive routing', true)
    app.set('trust proxy', true)
    app.use(rateLimitConfig)

    app.get('/auth', (req, res) => {
        res.redirect(options.authUrl)
    })
    app.use('/', serveStatic(reactFrontend('dist'), {fallthrough: true}))
    app.use('/assets', serveStatic(reactFrontend('dist/assets')))
    app.use('/locales', serveStatic(reactFrontend('dist/locales')))

    app.get('/app/api/v1/auth_url', (req, res) => {
        res.send({
            authUrl: options.authUrl
        })
    })

    app.get('/app/api/v1/additional_url', (req, res) => {
        res.send({
            success: true,
            additionalUrl: options.additionalUrl
        })
    })
    app.use(bodyParser.json())

    app.use((req, res, next) => {
        if (!req.path.includes('api')) {
            res.status(500).send('Frontend build not found in "ui" folder')
            return
        }
        next()
    })

    server.listen(options.port)
    log.info('Listening on port %s', options.port)
}
