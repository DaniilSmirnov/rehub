import {createRequire} from 'node:module'
import {afterEach, describe, expect, it, vi} from 'vitest'

// appium-sdb resolves appium-support to vendor/appium-support-shim
// (package.json "overrides"), so jimp, file-type and the old uuid stay out of the tree.
const sdbRequire = createRequire(createRequire(import.meta.url).resolve('appium-sdb'))

interface ShimLogger {
    debug(...args: unknown[]): void
    info(...args: unknown[]): void
    warn(...args: unknown[]): void
    error(...args: unknown[]): void
    errorAndThrow(err: unknown): never
}
interface Shim {
    logger: {getLogger(prefix?: string): ShimLogger}
    system: {isWindows(): boolean}
}

const shim = sdbRequire('appium-support') as Shim

describe('appium-support shim for appium-sdb', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        vi.unstubAllEnvs()
    })

    it('is the vendored shim, not the registry package', () => {
        expect(sdbRequire.resolve('appium-support')).toMatch(/vendor[\\/]appium-support-shim[\\/]index\.cjs$/)
        expect(() => sdbRequire.resolve('jimp')).toThrow()
    })

    it('formats messages with the logger prefix', () => {
        const out = vi.spyOn(console, 'log').mockImplementation(() => {})
        const err = vi.spyOn(console, 'error').mockImplementation(() => {})
        const log = shim.logger.getLogger('SDB')
        log.info('connected to %s', 'tv-1')
        log.warn('slow')
        expect(out).toHaveBeenCalledWith('[SDB] connected to tv-1')
        expect(err).toHaveBeenCalledWith('[SDB] slow')
    })

    it('prints debug only when DEBUG names the logger', () => {
        const out = vi.spyOn(console, 'log').mockImplementation(() => {})
        const log = shim.logger.getLogger('SDB')
        log.debug('hidden')
        expect(out).not.toHaveBeenCalled()
        vi.stubEnv('DEBUG', 'zmq,sdb')
        log.debug('shown')
        expect(out).toHaveBeenCalledWith('[SDB] shown')
    })

    it('errorAndThrow logs and throws an Error', () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const log = shim.logger.getLogger('SDB')
        expect(() => log.errorAndThrow('no device')).toThrow('no device')
        const original = new TypeError('bad')
        expect(() => log.errorAndThrow(original)).toThrow(original)
    })

    it('reports the platform', () => {
        expect(shim.system.isWindows()).toBe(process.platform === 'win32')
    })

    it('lets the Tizen SDB client load', async() => {
        const {SDB} = await import('appium-sdb')
        expect(typeof SDB).toBe('function')
    })
})
