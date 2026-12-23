import cookieSession from 'cookie-session'
import express from 'express'
import {ServerResponse, type IncomingMessage} from 'http'
import type {Socket} from 'socket.io'

interface CookieSessionOptions {
    name: string
    keys: string[]
}

export default (options: CookieSessionOptions) => {
    const app = express()
    const pending = new WeakMap<IncomingMessage, (error?: Error) => void>()
    const complete = (request: IncomingMessage, error?: Error) => {
        const next = pending.get(request)
        pending.delete(request)
        next?.(error)
    }
    app.use(cookieSession(options))
    app.use((req, _res) => complete(req))
    app.use((error: unknown, req: express.Request, _res: express.Response, _next: express.NextFunction) => {
        complete(req, error instanceof Error ? error : new Error(String(error)))
    })
    return (socket: Socket, next: (err?: Error) => void) => {
        const req = socket.request
        pending.set(req, next)
        app(req, new ServerResponse(req))
    }
}
