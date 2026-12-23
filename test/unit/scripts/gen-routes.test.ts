import {readFileSync} from 'node:fs'
import path from 'node:path'
import yaml from 'js-yaml'
import {describe, expect, it} from 'vitest'
import {generateRoutes, routeModule} from '../../../scripts/gen-routes.js'

const API_DIR = path.resolve(import.meta.dirname, '../../../lib/units/api')

describe('gen-routes', () => {
    it('writes a module that calls the controller operations, with delete as del', () => {
        const {file, source} = routeModule('/devices/{serial}/recording/', {
            post: {operationId: 'startScreenRecording'},
            delete: {operationId: 'stopScreenRecording'},
            'x-swagger-router-controller': 'recording',
        })
        expect(path.relative(API_DIR, file)).toBe('paths/devices/{serial}/recording.ts')
        expect(source).toContain("import {startScreenRecording, stopScreenRecording} from '../../../controllers/recording.js'")
        expect(source).toContain('export function post(req: Request, res: Response) {\n    return startScreenRecording(req, res)\n}')
        expect(source).toContain('export function del(req: Request, res: Response) {\n    return stopScreenRecording(req, res)\n}')
    })

    it('refuses a path without a controller or an operation without an id', () => {
        expect(() => routeModule('/a', {get: {operationId: 'x'}})).toThrow(/x-swagger-router-controller/)
        expect(() => routeModule('/a', {get: {}, 'x-swagger-router-controller': 'c'})).toThrow(/operationId/)
    })

    it('matches the committed route modules (run npm run build:swagger:routes after a spec change)', () => {
        const spec = yaml.load(readFileSync(path.join(API_DIR, 'swagger/api_v1.yaml'), 'utf8')) as any
        for (const {file, source} of generateRoutes(spec)) {
            expect(readFileSync(file, 'utf8'), path.relative(API_DIR, file)).toBe(source)
        }
    })
})
