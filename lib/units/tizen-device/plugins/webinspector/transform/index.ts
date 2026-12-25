// Transform exports
export { default as ArithmeticTransform } from './arithmetic.js'
export { default as BigIntTransform } from './BigInt.js'
export { default as FunctionTransform } from './Function.js'
export { default as HTMLTransform } from './HTML.js'
export { default as MapTransform } from './Map.js'

/**
 * Transform interface matching the main Replicator requirements
 */
export interface Transform {
    type: string
    lookup?: unknown
    shouldTransform(type: string, val: unknown): boolean
    toSerializable(val: unknown): unknown
    fromSerializable(val: unknown): unknown
}
