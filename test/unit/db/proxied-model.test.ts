import {beforeEach, describe, expect, it, vi} from 'vitest'

const sentry = vi.hoisted(() => ({
    getClient: vi.fn(),
    startSpan: vi.fn((_options: any, fn: () => unknown) => fn())
}))
vi.mock('@sentry/node', () => sentry)

const {default: proxiedModel} = await import('../../../lib/db/proxiedModel.js')

describe('proxiedModel', () => {
    beforeEach(() => {
        sentry.getClient.mockReset()
        sentry.startSpan.mockClear()
    })

    it('returns the model unchanged when Sentry is not initialised', () => {
        sentry.getClient.mockReturnValue(undefined)
        const model = {load: (token: string) => token}
        expect(proxiedModel(model)).toBe(model)
    })

    it('keeps arguments out of the span attributes', async() => {
        sentry.getClient.mockReturnValue({})
        const model = {
            loadAccessToken: async(email: string, token: string) => `${email}:${token}`,
            constant: 42
        }
        const wrapped = proxiedModel(model)

        await expect(wrapped.loadAccessToken('a@b.c', 'secret-token')).resolves.toBe('a@b.c:secret-token')
        expect(wrapped.constant).toBe(42)
        expect(sentry.startSpan).toHaveBeenCalledTimes(1)
        const [options] = sentry.startSpan.mock.calls[0]
        expect(options).toEqual({
            op: 'dbapi',
            name: 'loadAccessToken',
            attributes: {'dbapi.args.count': 2}
        })
        expect(JSON.stringify(options)).not.toContain('secret-token')
        expect(JSON.stringify(options)).not.toContain('a@b.c')
    })
})
