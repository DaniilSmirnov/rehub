import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {expect, it} from 'vitest'
import {generateRoutes} from '../../../../lib/units/api/gen-routes.js'

it('generates typed aliases for schema methods, including trailing-slash paths', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'rehub-routes-'))
    try {
        mkdirSync(path.join(directory, 'swagger'))
        writeFileSync(path.join(directory, 'swagger/api_v1.yaml'), JSON.stringify({paths: {
            '/devices/{serial}/': {
                'x-swagger-router-controller': 'devices',
                parameters: [{name: 'serial', in: 'path'}],
                get: {operationId: 'getDeviceBySerial'}, delete: {operationId: 'deleteDevice'}
            }, '/swagger.json': {}
        }}))
        const files = generateRoutes(directory)
        expect(files).toEqual([path.join(directory, 'paths/devices/{serial}.ts')])
        const source = readFileSync(files[0], 'utf8')
        expect(source).toContain("export {getDeviceBySerial as get, deleteDevice as del} from '../../controllers/devices.js'")
        expect(generateRoutes(directory)).toEqual(files)
        expect(readFileSync(files[0], 'utf8')).toBe(source)
    } finally {rmSync(directory, {recursive: true, force: true})}
})
