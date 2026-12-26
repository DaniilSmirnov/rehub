import {beforeEach, describe, expect, it, vi} from 'vitest'
vi.mock('../../../../lib/db/api.js', () => ({default: {loadDevice: vi.fn()}}))
import dbapi from '../../../../lib/db/api.js'
import {getDeviceDiagnostics, retryDeviceConnection} from '../../../../lib/units/api/controllers/device-diagnostics.js'
import {PROVIDER_CONTROL_SERIAL} from '../../../../lib/units/provider/diagnostics.js'

function setup(privilege = 'user') {
    const req: any = {params: {serial: 'usb'}, user: {email: 'user@example.com', privilege, groups: {subscribed: ['group']}},
        options: {txmanager: {runTransaction: vi.fn().mockResolvedValue({body: {diagnostics: {status: 'ready'}}})}}}
    const res: any = {status: vi.fn(), json: vi.fn()}
    res.status.mockReturnValue(res)
    return {req, res}
}
beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(dbapi.loadDevice).mockResolvedValue({serial: 'usb', platform: 'Android', provider: {name: 'provider'}} as never)
})
describe('device diagnostics API', () => {
    it('reads diagnostics through the provider even when the device worker is absent', async() => {
        const {req, res} = setup('admin')
        await getDeviceDiagnostics(req, res)
        expect(dbapi.loadDevice).toHaveBeenCalledWith(['group'], 'usb')
        expect(req.options.txmanager.runTransaction).toHaveBeenCalledWith('provider', PROVIDER_CONTROL_SERIAL,
            expect.anything(), {serial: 'usb', retry: false}, {timeout: 5000})
        expect(res.json).toHaveBeenCalledWith({success: true, diagnostics: {status: 'ready'}})
    })
    it('rejects diagnostics requests from ordinary users before sending a command', async() => {
        const {req, res} = setup()
        await getDeviceDiagnostics(req, res)
        expect(res.status).toHaveBeenCalledWith(403)
        expect(dbapi.loadDevice).not.toHaveBeenCalled()
        expect(req.options.txmanager.runTransaction).not.toHaveBeenCalled()
    })
    it('rejects reconnect requests from ordinary users before sending a command', async() => {
        const {req, res} = setup()
        await retryDeviceConnection(req, res)
        expect(res.status).toHaveBeenCalledWith(403)
        expect(req.options.txmanager.runTransaction).not.toHaveBeenCalled()
    })
    it('does not expose devices outside the subscribed groups', async() => {
        const {req, res} = setup('admin')
        vi.mocked(dbapi.loadDevice).mockResolvedValue(null as never)
        await retryDeviceConnection(req, res)
        expect(res.status).toHaveBeenCalledWith(404)
        expect(req.options.txmanager.runTransaction).not.toHaveBeenCalled()
    })
    it('accepts administrator reconnect requests', async() => {
        const {req, res} = setup('admin')
        await retryDeviceConnection(req, res)
        expect(req.options.txmanager.runTransaction.mock.calls[0][3]).toEqual({serial: 'usb', retry: true})
    })
    it.each(['Android', 'iOS'])('supports diagnosis and reconnect for %s providers', async(platform) => {
        const {req, res} = setup('admin')
        vi.mocked(dbapi.loadDevice).mockResolvedValue({serial: 'usb', platform, provider: {name: 'provider'}} as never)
        await getDeviceDiagnostics(req, res)
        await retryDeviceConnection(req, res)
        expect(req.options.txmanager.runTransaction).toHaveBeenCalledTimes(2)
    })
    it('rejects unsupported platforms without sending provider commands', async() => {
        const {req, res} = setup('admin')
        vi.mocked(dbapi.loadDevice).mockResolvedValue({platform: 'Tizen', provider: {name: 'provider'}} as never)
        await getDeviceDiagnostics(req, res)
        expect(res.status).toHaveBeenCalledWith(409)
        expect(req.options.txmanager.runTransaction).not.toHaveBeenCalled()
    })
    it('reports an unavailable provider without inventing a disconnect cause', async() => {
        const {req, res} = setup('admin')
        req.options.txmanager.runTransaction.mockRejectedValue(new Error('timeout'))
        await getDeviceDiagnostics(req, res)
        expect(res.status).toHaveBeenCalledWith(504)
    })
    it('surfaces a provider refusal as a conflict', async() => {
        const {req, res} = setup('admin')
        req.options.txmanager.runTransaction.mockRejectedValue({data: 'Device is in use'})
        await retryDeviceConnection(req, res)
        expect(res.status).toHaveBeenCalledWith(409)
        expect(res.json).toHaveBeenCalledWith({success: false, description: 'Device is in use'})
    })
})
