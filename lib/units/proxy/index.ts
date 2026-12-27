import {errorMessage as formatCaughtError} from '../../util/validation.js'
//
// proxy: the single central ROUTER (bind), the only public entry for the app
// side. It reads only the routing header frames and never decodes the Envelope
// body. All routing decisions live in the pure ProxyRouting module; this unit
// is just the ZMQ I/O glue.
//
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import { RouterSocket } from '../../util/zmqsocket.js'
import { DropReporter } from '../../util/drop-reporter.js'
import { ProxyRouting } from './routing.js'

interface Options {
    name?: string
    endpoints: {
        router: string
    }
}

export default async (options: Options) => {
    const log = logger.createLogger('proxy')
    if (options.name) {
        logger.setGlobalIdentifier(options.name)
    }

    const routing = new ProxyRouting()
    const router = new RouterSocket()

    // Undeliverable sends are counted per peer and reported once per interval
    const dropped = new DropReporter(log, 'Undeliverable to')

    // Fire-and-forget: with mandatory=true the send is in-memory and nearly
    // instant, so awaiting each one buys nothing. EHOSTUNREACH for a gone peer
    // is caught per send.
    router.on('frames', (frames) => {
        try {
            const sends = routing.route(frames)
            for (const {target, frames: out} of sends) {
                router.send([target, ...out]).catch((err) => {
                    if (err?.code === 'EHOSTUNREACH') {routing.unregisterBroadcastReceiver(target)}
                    dropped.drop(target.toString(), err)
                })
            }
        }
        catch (err: unknown) {
            log.error('Routing error: %s', formatCaughtError(err) || err)
        }
    })

    await router.bind(options.endpoints.router)
    log.info('proxy ROUTER listening on %s', options.endpoints.router)

    lifecycle.observe(() => {
        dropped.close()
        return router.close()
    })

    // Returned so callers/tests can drive teardown explicitly.
    return {router, routing}
}
