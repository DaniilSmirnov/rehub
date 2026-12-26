import type {RequestHandler} from 'express'

/*
 * Headers for the pages of the app unit. The page holds the login token and controls
 * devices, so:
 * - frame-ancestors: no other site may load it in a frame and trick a user into clicks on a
 *   device (clickjacking). Sites that embed rehub on purpose are listed with --frame-ancestors.
 * - Content-Security-Policy: scripts only from the app itself, so injected markup cannot run.
 *   Device screens and the WebSocket may live on provider hosts, hence ws:/wss: in connect-src.
 * - Referrer-Policy: a token passed in a URL does not leak to other sites.
 */
export interface SecurityHeaderOptions {
    // Origins allowed to embed the app, e.g. https://portal.example.com; 'self' is always allowed
    frameAncestors?: string[]
}

export const contentSecurityPolicy = (options: SecurityHeaderOptions = {}): string => {
    const ancestors = ["'self'", ...(options.frameAncestors ?? []).map(origin => origin.trim()).filter(Boolean)]
    return [
        "default-src 'self'",
        "script-src 'self'",
        // React and the design system set inline styles
        "style-src 'self' 'unsafe-inline'",
        // Browser logos come from cdnjs; screenshots and screens are blobs
        "img-src 'self' data: blob: https://cdnjs.cloudflare.com",
        "media-src 'self' blob:",
        "font-src 'self' data:",
        "connect-src 'self' ws: wss: http: https:",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        `frame-ancestors ${[...new Set(ancestors)].join(' ')}`,
    ].join('; ')
}

export const securityHeaders = (options: SecurityHeaderOptions = {}): RequestHandler => {
    const csp = contentSecurityPolicy(options)
    const sameOriginOnly = !(options.frameAncestors ?? []).some(origin => origin.trim())
    return (_req, res, next) => {
        res.setHeader('Content-Security-Policy', csp)
        // For browsers without frame-ancestors; it cannot name other origins
        if (sameOriginOnly) {
            res.setHeader('X-Frame-Options', 'SAMEORIGIN')
        }
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.setHeader('Referrer-Policy', 'no-referrer')
        res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=()')
        next()
    }
}
