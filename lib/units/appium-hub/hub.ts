import {errorMessage as formatCaughtError, isRecord} from '../../util/validation.js'
import http from 'node:http'
import {createHash, randomUUID, timingSafeEqual} from 'node:crypto'
import express from 'express'
import httpProxy from 'http-proxy'
import type {Request, Response} from 'express'
import {
    appiumSessionBody,
    CapabilitiesError,
    mergeCapabilities,
    parseDeviceRequest,
} from './capabilities.js'
import {RehubError} from './rehub-client.js'
import type {Lease, RehubClient} from './rehub-client.js'

// A WebDriver endpoint in front of Appium. A new session takes a device that matches the
// capabilities, connects it to the hub's ADB server and opens the session on Appium; every
// command of the session then goes to Appium as is, and ending the session (or leaving it
// idle) releases the device.

export interface AdbConnector {
    connect(remoteConnectUrl: string): Promise<void>
    disconnect(remoteConnectUrl: string): Promise<void>
}

export interface HubOptions {
    appiumUrl: string
    adbHost: string
    adbPort: number
    /** The first port of the range handed out to UiAutomator2 sessions as systemPort */
    systemPortStart: number
    systemPortCount: number
    /** How long Appium may take to start a session */
    createTimeout: number
}

export interface HubDeps {
    rehub: RehubClient
    adb: AdbConnector
    log: {info(...args: unknown[]): void, warn(...args: unknown[]): void, error(...args: unknown[]): void}
    fetch?: typeof fetch
}

interface Session {
    id: string
    token: string
    // The Authorization header the session was created with: every later command must bring it
    bearer?: string
    lease: Lease
    systemPort: number
    idleTimeout: number
    timer?: NodeJS.Timeout
    ending?: Promise<void>
}

const W3C_STATUS: Record<string, number> = {
    'invalid argument': 400,
    'invalid session id': 404,
    'unknown command': 404,
    'session not created': 500,
    'unknown error': 500,
}

// The proxy hands an express response for HTTP, and a raw socket for a websocket upgrade
const isExpressResponse = (res: unknown): res is Response =>
    res instanceof http.ServerResponse && typeof (res as {status?: unknown}).status === 'function'

export function webdriverError(res: Response, error: string, message: string) {
    res.status(W3C_STATUS[error] ?? 500).json({value: {error, message, stacktrace: ''}})
}

const sameToken = (given: string, expected: string): boolean => {
    const a = createHash('sha256').update(given).digest()
    const b = createHash('sha256').update(expected).digest()
    return timingSafeEqual(a, b)
}

const bearer = (req: Request): string | undefined => {
    const match = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')
    return match?.[1]
}

export function createHub(options: HubOptions, deps: HubDeps) {
    const app = express()
    const appiumUrl = new URL(options.appiumUrl)
    const appiumBase = appiumUrl.pathname.replace(/\/+$/, '')
    const fetchImpl = deps.fetch ?? fetch
    const sessions = new Map<string, Session>()
    const usedPorts = new Set<number>()
    const proxy = httpProxy.createProxyServer({target: appiumUrl.origin, proxyTimeout: 0})

    proxy.on('error', (err, _req, res) => {
        deps.log.warn('Appium did not answer: %s', formatCaughtError(err))
        if (isExpressResponse(res) && !res.headersSent) {
            webdriverError(res, 'unknown error', `Appium did not answer: ${formatCaughtError(err)}`)
        }
    })

    const takePort = (): number => {
        for (let i = 0; i < options.systemPortCount; i++) {
            const port = options.systemPortStart + i
            if (!usedPorts.has(port)) {
                usedPorts.add(port)
                return port
            }
        }
        throw new CapabilitiesError('The hub runs as many sessions as it has system ports')
    }

    const appium = (path: string, init: RequestInit = {}) =>
        fetchImpl(`${appiumUrl.origin}${appiumBase}${path}`, {
            ...init,
            headers: {'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined)},
        })

    const releaseDevice = async(session: Pick<Session, 'token' | 'lease' | 'systemPort'>) => {
        usedPorts.delete(session.systemPort)
        if (session.lease.platform === 'android') {
            await deps.adb.disconnect(session.lease.remoteConnectUrl).catch(() => {})
        }
        await deps.rehub.release(session.token, session.lease)
        deps.log.info('Released %s', session.lease.serial)
    }

    // Ends a session once, whether the client, the idle timer or a shutdown asks first
    const endSession = (session: Session, deleteOnAppium: boolean): Promise<void> => {
        session.ending ??= (async() => {
            clearTimeout(session.timer)
            sessions.delete(session.id)
            if (deleteOnAppium) {
                await appium(`/session/${session.id}`, {method: 'DELETE'}).catch(() => {})
            }
            await releaseDevice(session)
        })()
        return session.ending
    }

    const touch = (session: Session) => {
        clearTimeout(session.timer)
        session.timer = setTimeout(() => {
            deps.log.info('Session %s was idle for %s s; ending it', session.id, String(session.idleTimeout))
            void endSession(session, true)
        }, session.idleTimeout * 1000)
        session.timer.unref?.()
    }

    const newSession = async(req: Request, res: Response) => {
        let request
        let caps
        try {
            caps = mergeCapabilities(req.body)
            request = parseDeviceRequest(caps)
        }
        catch (err: unknown) {
            return webdriverError(res, 'invalid argument', formatCaughtError(err))
        }
        const token = request.token ?? bearer(req)
        if (!token) {
            return webdriverError(res, 'session not created',
                'Pass a rehub access token in the rehub:token capability or an Authorization: Bearer header')
        }

        // A free system port first, so that a full hub does not take a device it cannot use
        let systemPort: number
        try {
            systemPort = takePort()
        }
        catch (err: unknown) {
            return webdriverError(res, 'session not created', formatCaughtError(err))
        }

        let lease: Lease
        try {
            lease = await deps.rehub.acquire(token, request, `appium-${randomUUID()}`)
        }
        catch (err: unknown) {
            usedPorts.delete(systemPort)
            const reason = err instanceof RehubError ? formatCaughtError(err) : `rehub is unreachable: ${formatCaughtError(err)}`
            return webdriverError(res, 'session not created', `No device: ${reason}`)
        }
        deps.log.info('Took %s for a new session', lease.serial)

        try {
            if (lease.platform === 'android') {
                await deps.adb.connect(lease.remoteConnectUrl)
            }
            const body = appiumSessionBody(caps, {
                platform: lease.platform,
                serial: lease.serial,
                remoteConnectUrl: lease.remoteConnectUrl,
                adbHost: options.adbHost,
                adbPort: options.adbPort,
                systemPort,
            })
            const response = await appium('/session', {
                method: 'POST',
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(options.createTimeout),
            })
            const answer: unknown = await response.json().catch(() => ({}))
            const value = isRecord(answer) && isRecord(answer.value) ? answer.value : undefined
            const id = value?.sessionId ?? (isRecord(answer) ? answer.sessionId : undefined)
            if (!response.ok || typeof id !== 'string') {
                await releaseDevice({token, lease, systemPort})
                return res.status(response.ok ? 500 : response.status).json(value ? answer : {
                    value: {error: 'session not created', message: 'Appium did not start a session', stacktrace: ''},
                })
            }
            const session: Session = {id, token, bearer: bearer(req), lease, systemPort, idleTimeout: request.idleTimeout}
            sessions.set(id, session)
            touch(session)
            deps.log.info('Session %s runs on %s', id, lease.serial)
            return res.status(response.status).json(answer)
        }
        catch (err: unknown) {
            await releaseDevice({token, lease, systemPort})
            return webdriverError(res, 'session not created', `Appium could not start a session: ${formatCaughtError(err)}`)
        }
    }

    /*
     * The session of this request, if the request may drive it. A session created with an
     * Authorization header takes commands only with the same header, and a command that names
     * another token is refused, so a session id seen in a log is not enough to take over a
     * device. Clients that passed the token as the rehub:token capability send no header.
     */
    const sessionFor = (req: Request): Session | undefined => {
        const session = sessions.get(req.params.id)
        if (!session) {
            return undefined
        }
        const given = bearer(req)
        if ((session.bearer !== undefined || given !== undefined) && !sameToken(given ?? '', session.bearer ?? session.token)) {
            deps.log.warn('Refused a command for session %s: its token does not match', session.id)
            return undefined
        }
        return session
    }

    const deleteSession = async(req: Request, res: Response) => {
        const session = sessionFor(req)
        if (!session) {
            return webdriverError(res, 'invalid session id', `No session ${req.params.id}`)
        }
        clearTimeout(session.timer)
        const response = await appium(`/session/${session.id}`, {method: 'DELETE'}).catch(() => null)
        const answer = response ? await response.json().catch(() => ({value: null})) : {value: null}
        await endSession(session, false)
        return res.status(response?.status ?? 200).json(answer)
    }

    const command = (req: Request, res: Response) => {
        const session = sessionFor(req)
        if (!session) {
            return webdriverError(res, 'invalid session id', `No session ${req.params.id}`)
        }
        touch(session)
        const tail = req.originalUrl.slice(req.originalUrl.indexOf(`/session/${req.params.id}`))
        req.url = `${appiumBase}${tail}`
        proxy.web(req, res)
    }

    for (const base of ['/wd/hub', '']) {
        app.get(`${base}/status`, (_req, res) => {
            res.json({value: {ready: true, message: `rehub Appium hub, ${sessions.size} session(s)`}})
        })
        app.post(`${base}/session`, express.json({limit: '1mb'}), newSession)
        app.delete(`${base}/session/:id`, deleteSession)
        app.all(`${base}/session/:id/*`, command)
    }
    app.use((_req, res) => webdriverError(res, 'unknown command', 'Unknown command'))

    return {
        app,
        sessions,
        /** Ends every session, e.g. on shutdown */
        close: async() => {
            await Promise.all([...sessions.values()].map(session => endSession(session, true)))
            proxy.close()
        },
    }
}
