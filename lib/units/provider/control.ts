import {errorMessage as formatCaughtError} from '../../util/validation.js'
import { DealerSocket } from '../../util/zmqsocket.js'
import { DeviceTransport } from '../../wire/device-transport.js'
import { deviceKey } from '../../wire/frame.js'
import { Any } from '../../wire/google/protobuf/any.js'
import { DeviceDiagnosticsRequest,ProviderControlAnnounce } from '../../wire/provider-control.js'
import wireutil from '../../wire/util.js'
import { Envelope } from '../../wire/wire.js'
import { PROVIDER_CONTROL_SERIAL } from './diagnostics.js'

export function createProviderControl(name: string, endpoint: string,
    handle: (serial: string, retry: boolean) => Promise<object>) {
    const dealer = new DealerSocket({routingId: deviceKey(name, PROVIDER_CONTROL_SERIAL)})
    const transport = new DeviceTransport(dealer)
    transport.on('message', async(channel: string, bytes: Buffer) => {
        const envelope = Envelope.fromBinary(bytes)
        if (!envelope.message || !Any.contains(envelope.message, DeviceDiagnosticsRequest)) {return}
        const request = Any.unpack(envelope.message, DeviceDiagnosticsRequest)
        const reply = wireutil.reply(PROVIDER_CONTROL_SERIAL)
        try {
            const body = await handle(request.serial, request.retry ?? false)
            transport.send([channel, reply.okay('success', body)])
        }
        catch (err: unknown) {
            transport.send([channel, reply.fail(formatCaughtError(err) || 'Recovery failed')])
        }
    })
    dealer.connect(endpoint)
    const announce = () => transport.send([wireutil.global, wireutil.pack(ProviderControlAnnounce, {})])
    announce()
    const timer = setInterval(announce, 10_000)
    timer.unref()
    return {close: async() => {clearInterval(timer); await transport.close()}}
}
