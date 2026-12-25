import { MessageType } from "@protobuf-ts/runtime";
import { createLogger } from "../util/logger.ts";
const allClasses = await import('./wire.ts')


const log = createLogger('wire:legacy')

interface UnknownMessage<T extends object> {
    new(...args: unknown[]): T
    type: MessageType<T>
}

const alerted = new Set<string>()

/**
 * @deprecated Do not use the proxy for the constructor. Import the model directly from wire.ts
 */
const constructors: Record<string, UnknownMessage<object>> = {}
export default new Proxy(constructors, {
    get(target, prop, _receiver) {
        const messageType: unknown = Reflect.get(allClasses, prop)
        if (!(messageType instanceof MessageType)) {
            throw new Error(`Unknown message type tried constructing: ${prop.toString()}`)
        }
        if (!alerted.has(messageType.typeName)) {
            alerted.add(messageType.typeName)
            log.warn('Legacy contstructor lookup for %s', messageType.typeName)
        }
        const construct = function constructor(this: object, ...args: unknown[]) {
            const message = messageType.create(Object.fromEntries(messageType.fields.map((name, index) => ([name.localName, args[index]]))))
            Object.assign(this, message)
        }
        construct.type = messageType
        return construct
    }
})
