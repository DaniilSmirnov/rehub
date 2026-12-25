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
    const pending = new WeakMap<IncomingMessage, {next: (error?: Error) => void, prototype: object | null}>()
    const complete = (request: IncomingMessage, error?: Error) => {
        const entry = pending.get(request)
        if (!entry) {return}
        pending.delete(request)
        // Express gives the request its own prototype, whose getters (ip, ...) make the
        // next socket.io middleware fail to set them; and a middleware that throws inside
        // this express app would be swallowed by its error handler. So hand back a plain
        // request, outside express.
        Object.setPrototypeOf(request, entry.prototype)
        queueMicrotask(() => entry.next(error))
    }
    app.use(cookieSession(options))
    app.use((req, _res) => complete(req))
    app.use((error: unknown, req: express.Request, _res: express.Response, _next: express.NextFunction) => {
        complete(req, error instanceof Error ? error : new Error(String(error)))
    })
    return (socket: Socket, next: (err?: Error) => void) => {
        const req = socket.request
        pending.set(req, {next, prototype: Object.getPrototypeOf(req)})
        app(req, new ServerResponse(req))
    }
}
