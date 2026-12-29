import {errorMessage} from '../../../util/validation.js'
import type { Socket } from 'socket.io'
import dbapi from '../../../db/api.js'
import { createAccessTokenCheck } from '../../../util/access-token-check.js'
import * as jwtutil from '../../../util/jwtutil.js'
import logger from '../../../util/logger.js'
import {allowsWebSocket, scopeOf, userForScope} from '../../../util/token-scope.js'

/* Shared by every namespace of the unit */
const accessTokenExists = createAccessTokenCheck(id => dbapi.loadAccessTokenById(id).then(Boolean))

interface AuthOptions {
    secret: string
}

export default (options: AuthOptions) => {
    const log = logger.createLogger('websocket')
    return async (socket: Socket, next: (err?: Error) => void) => {
        try {
            const req = socket.request
            const tokenRaw = socket.handshake.auth.token
            const token = jwtutil.decode(tokenRaw, options.secret)
            if (typeof tokenRaw !== 'string') {return next(new Error('Invalid authorization token'))}
            Object.assign(req, {internalJwt: tokenRaw})

            if (!token?.email || token.watch !== undefined) {
                return next(new Error('Invalid user'))
            }
            // A read-only token must not control devices
            if (!allowsWebSocket(scopeOf(token))) {
                return next(new Error('Token scope does not allow WebSocket access'))
            }

            try {
                if (token.jti && !await accessTokenExists(token.jti)) {
                    return next(new Error('Invalid user'))
                }

                const loaded = await dbapi.loadUser(token.email)
                if (loaded) {
                    // Users created before adbKeys was always written (older versions added it
                    // with the first key) have no such field: read it as no keys
                    const user = Array.isArray(loaded.adbKeys) ? loaded : {...loaded, adbKeys: []}
                    Object.assign(req, {user: userForScope(user, scopeOf(token)), tokenScope: scopeOf(token)})
                    // An established connection must not outlive expiry or token revocation.
                    socket.use(async (_packet, proceed) => {
                        try {
                            const current = jwtutil.decode(tokenRaw, options.secret)
                            if (!current?.email || (current.jti && !await accessTokenExists(current.jti))) {
                                socket.disconnect(true)
                                return proceed(new Error('Invalid user'))
                            }
                            proceed()
                        }
                        catch {
                            socket.disconnect(true)
                            proceed(new Error('Invalid user'))
                        }
                    })
                    return next()
                }
                else {
                    return next(new Error('Invalid user'))
                }
            }
            catch (e: unknown) {
                log.error('WS Auth error: %s', errorMessage(e))
                return next(new Error('Unknown error'))
            }
        }
        catch (e: unknown) {
            log.error('WS Auth error: %s', errorMessage(e))
            return next(new Error('Missing authorization token'))
        }
    }
}
