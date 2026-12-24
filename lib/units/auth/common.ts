import {errorStack as caughtErrorStack} from '../../util/validation.js'
import http from 'node:http'
import express from 'express'
import logger from '../../util/logger.js'
import lifecycle from '../../util/lifecycle.js'
import rateLimitConfig from '../ratelimit/index.js'
import db from '../../db/index.js'
import dbapi from '../../db/api.js'

// The pieces every login method shares. Each method is a strategy: its own routes, all under
// its own paths, so that several of them can run in one auth unit side by side.

export interface AuthStrategy {
    /** As in --strategy, e.g. ldap */
    name: string
    /** Shown on the page that lets the user pick a method */
    label: string
    /** Where its login starts, e.g. /auth/ldap/ */
    loginPath: string
    router: express.Router
    /** Its /auth/contact answer names the owner of the root group, from the database */
    needsDb?: boolean
}

export interface AuthAppOptions {
    strategies: AuthStrategy[]
    supportUrl?: string
    docsUrl?: string
    /** The X-devicehub-unit header */
    unitName?: string
}

export const strategyRouter = () => express.Router({strict: true, caseSensitive: true})

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)

export function chooserPage(strategies: AuthStrategy[]): string {
    const links = strategies
        .map(s => `<li><a href="${escapeHtml(s.loginPath)}">${escapeHtml(s.label)}</a></li>`)
        .join('\n')
    return '<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>Sign in</title>' +
        '<meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<style>body{font-family:system-ui,sans-serif;margin:15vh auto;max-width:22rem;padding:0 1rem}' +
        'ul{list-style:none;padding:0}li{margin:.5rem 0}a{display:block;padding:.75rem 1rem;border:1px solid #ccc;' +
        'border-radius:8px;text-decoration:none;color:inherit}a:hover{background:#f3f3f3}</style></head>' +
        `<body><h1>Sign in</h1><ul>\n${links}\n</ul></body></html>`
}

export function createAuthApp(options: AuthAppOptions): express.Express {
    const log = logger.createLogger(options.unitName ?? 'auth')
    const {strategies} = options
    if (!strategies.length) {
        throw new Error('No login method given')
    }
    const app = express()
    app.set('strict routing', true)
    app.set('case sensitive routing', true)
    app.use((_req, res, next) => {
        res.setHeader('X-devicehub-unit', options.unitName ?? 'auth')
        next()
    })
    app.use(rateLimitConfig)

    app.get('/auth/contact', async(_req, res) => {
        const answer: Record<string, unknown> = {success: true, contactUrl: options.supportUrl}
        if (strategies.some(s => s.needsDb)) {
            try {
                answer.contact = (await dbapi.getRootGroup())?.owner
            }
            catch (err: unknown) {
                log.error('Unexpected error %s', caughtErrorStack(err))
                res.status(500).json({success: false, error: 'ServerError'})
                return
            }
        }
        res.status(200).json(answer)
    })
    app.get('/auth/docs', (_req, res) => {
        res.status(200).json({success: true, docsUrl: options.docsUrl})
    })

    // A proxy may send the bare /auth path here instead of to the app unit. With one method
    // it starts that login; with several, the user picks one
    app.get(['/', '/auth', '/auth/'], (_req, res) => {
        if (strategies.length === 1) {
            res.redirect(strategies[0].loginPath)
        }
        else {
            res.type('html').send(chooserPage(strategies))
        }
    })

    for (const strategy of strategies) {
        app.use(strategy.router)
    }
    return app
}

export async function startAuthServer(options: AuthAppOptions & {port: number}) {
    const log = logger.createLogger(options.unitName ?? 'auth')
    if (options.strategies.some(s => s.needsDb)) {
        await db.connect()
    }
    const server = http.createServer(createAuthApp(options))
    lifecycle.observe(() => {
        log.info('Waiting for client connections to end')
        return new Promise<void>(resolve => server.close(() => resolve()))
    })
    server.listen(options.port)
    log.info('Listening on port %s with %s', String(options.port), options.strategies.map(s => s.name).join(', '))
    return server
}
