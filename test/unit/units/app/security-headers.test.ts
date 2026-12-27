import {describe, expect, it, vi} from 'vitest'
import {contentSecurityPolicy, securityHeaders} from '../../../../lib/units/app/security-headers.js'
import {tokenFragment, withTokenFragment} from '../../../../lib/util/urlutil.js'

const headersOf = (options?: Parameters<typeof securityHeaders>[0]) => {
    const set: Record<string, string> = {}
    const next = vi.fn()
    securityHeaders(options)({} as any, {setHeader: (k: string, v: string) => {set[k] = v}} as any, next)
    expect(next).toHaveBeenCalled()
    return set
}

describe('app security headers', () => {
    it('keeps other sites from framing the app by default', () => {
        const headers = headersOf()
        expect(headers['Content-Security-Policy']).toContain("frame-ancestors 'self'")
        expect(headers['X-Frame-Options']).toBe('SAMEORIGIN')
        expect(headers['X-Content-Type-Options']).toBe('nosniff')
        expect(headers['Referrer-Policy']).toBe('no-referrer')
    })

    it('lets the listed origins embed the app', () => {
        const headers = headersOf({frameAncestors: ['https://portal.example.com']})
        expect(headers['Content-Security-Policy']).toContain("frame-ancestors 'self' https://portal.example.com")
        expect(headers['X-Frame-Options']).toBeUndefined()
    })

    it('runs scripts only from the app and never string eval', () => {
        const csp = contentSecurityPolicy()
        expect(csp).toContain("script-src 'self'")
        expect(csp).not.toContain('unsafe-eval')
        expect(csp).toContain("object-src 'none'")
    })
})

describe('login token in the URL fragment', () => {
    it('puts the token where the browser does not send it to a server', () => {
        expect(tokenFragment('a.b.c')).toBe('#/?jwt=a.b.c')
        expect(withTokenFragment('https://farm.example.com/', 'a.b.c')).toBe('https://farm.example.com/#/?jwt=a.b.c')
        expect(withTokenFragment('https://farm.example.com/#/old', 'a.b.c')).toBe('https://farm.example.com/#/?jwt=a.b.c')
    })
})
