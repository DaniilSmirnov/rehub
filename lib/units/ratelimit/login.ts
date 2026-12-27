import basicAuth from 'basic-auth'
import type {Request} from 'express'
import {rateLimit} from 'express-rate-limit'
import {clientKey} from './client-key.js'

/*
 * Failed sign-ins, per client and account: stops guessing passwords (LDAP, the basic auth in
 * front of auth-mock). Behind a proxy that does not send X-Real-IP every client has the
 * proxy's address, so the account is part of the key: a stranger's failures lock only the
 * account they guess at, not every user. Successful sign-ins are not counted.
 */
const account = (req: Request): string => {
    const body: unknown = req.body
    if (body && typeof body === 'object') {
        const {username, email} = body as Record<string, unknown>
        if (typeof username === 'string') {return username.toLowerCase()}
        if (typeof email === 'string') {return email.toLowerCase()}
    }
    return basicAuth(req)?.name?.toLowerCase() ?? ''
}

export const loginKey = (req: Request) => `${clientKey(req)}|${account(req)}`

export const createLoginRateLimit = () => rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: loginKey,
    validate: {xForwardedForHeader: false},
    message: {success: false, error: 'TooManyAttempts'}
})

export const loginRateLimit = createLoginRateLimit()

export default loginRateLimit
