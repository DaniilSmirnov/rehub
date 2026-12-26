import crypto from 'node:crypto'
import type {Request} from 'express'
import {parse as parseCookie} from 'cookie'

/*
 * OAuth 2.0 state kept in a cookie. Without a state anyone could send a victim's browser to
 * the callback with the attacker's authorization code and sign them in as the attacker
 * (login CSRF). passport-oauth2 keeps state in a session, which this unit does not have,
 * so the state goes in a short-lived httpOnly cookie and the callback must bring it back.
 */
export const STATE_COOKIE = 'oauth2-state'
const MAX_AGE = 10 * 60 * 1000

type Stored = (err: Error | null, state?: string) => void
type Verified = (err: Error | null, ok: boolean, info?: {message: string}) => void

export class CookieStateStore {
    constructor(private readonly secure: boolean) {}

    store(req: Request, _meta: unknown, callback: Stored) {
        const state = crypto.randomBytes(24).toString('base64url')
        req.res?.cookie(STATE_COOKIE, state, {
            httpOnly: true,
            secure: this.secure,
            sameSite: 'lax',
            maxAge: MAX_AGE,
            path: '/auth/oauth'
        })
        callback(null, state)
    }

    verify(req: Request, provided: unknown, callback: Verified) {
        const expected = parseCookie(req.headers.cookie ?? '')[STATE_COOKIE]
        req.res?.clearCookie(STATE_COOKIE, {path: '/auth/oauth'})
        const ok = typeof provided === 'string' && typeof expected === 'string' && provided.length === expected.length &&
            crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected))
        callback(null, ok, ok ? undefined : {message: 'Invalid or missing OAuth 2.0 state'})
    }
}
