import {errorMessage as formatCaughtError} from '../../../util/validation.js'
//
// The unit-wide broadcast fan-out for the websocket unit.
//
// A single WireRouter decodes each inbound broadcast once and calls dispatch();
// the hub fans the decoded message out to each connection's per-type handler.
// A connection registers a plain map of `messageTypeName -> handler` once on
// connect and is removed on disconnect — no per-client router, no per-client
// transport subscriptions.
//
import logger from '../../../util/logger.js'

const log = logger.createLogger('websocket:clientDispatcher')

// A handler for one decoded broadcast message, scoped to one connection. Mirrors
// the WireRouter callback shape: (channel, message).
export type MessageHandler = (channel: string, message: unknown) => void

// The per-connection handler map: message type name -> handler.
export type HandlerMap = Record<string, MessageHandler>

const deepFreeze = <T>(value: T): T => {
    // Typed arrays (protobuf bytes) cannot be frozen and are left as they are
    if (value !== null && typeof value === 'object' && !ArrayBuffer.isView(value) && !Object.isFrozen(value)) {
        Object.freeze(value)
        for (const nested of Object.values(value)) {deepFreeze(nested)}
    }
    return value
}

export class ClientDispatcher {
    private connections = new Map<string, HandlerMap>()

    // Register a connection's handler map. Called once per socket on connect.
    add(id: string, handlers: HandlerMap): void {
        this.connections.set(id, handlers)
    }

    // Drop a connection on disconnect so it stops receiving broadcasts.
    remove(id: string): void {
        this.connections.delete(id)
    }

    get size(): number {
        return this.connections.size
    }

    // Fan a decoded broadcast out to every connection that handles `typeName`.
    // A throwing handler is isolated so it cannot starve the other connections.
    //
    // The message is copied once and frozen, then shared: a copy per connection made every
    // broadcast cost O(connections) deep clones, the first thing to saturate the unit with
    // many open tabs. A handler that tries to mutate it throws and is isolated like any other.
    dispatch(typeName: string, channel: string, message: unknown): void {
        let shared: unknown
        let prepared = false
        for (const handlers of this.connections.values()) {
            const handler = handlers[typeName]
            if (!handler) {
                continue
            }
            if (!prepared) {
                shared = deepFreeze(structuredClone(message))
                prepared = true
            }
            try {
                handler(channel, shared)
            }
            catch (err: unknown) {
                log.error('Broadcast handler for %s failed: %s', typeName, err instanceof Error ? formatCaughtError(err) : String(err))
            }
        }
    }
}
