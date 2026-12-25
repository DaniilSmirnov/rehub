import 'rfb2'
import type {ConnectionOptions, RfbClient as InjectedRfbClient} from '../units/vnc-device/support/rfb-client.js'

declare module 'rfb2' {
    // rfbclient.js accepts an injected transport and passes only the credential
    // callback to credentialsCallback. The packaged declaration omits this API.
    function createConnection(options: ConnectionOptions): InjectedRfbClient
}
