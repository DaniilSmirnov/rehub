/**
 * Test doubles for wide types of which the code under test reads only a few
 * members: an Express request, a MongoDB document, a transaction manager.
 *
 * Only declared members can be given, at any depth, so a typo or a value of the
 * wrong type still fails to compile. A member the code reads but the test left
 * out is undefined at runtime, exactly as it was before the test was typed.
 */
export type DeepPartial<T> =
    T extends (...args: never[]) => unknown ? T
        : T extends readonly (infer E)[] ? DeepPartial<E>[]
            : T extends object ? {[K in keyof T]?: DeepPartial<T[K]>}
                : T

export function partial<T>(value: DeepPartial<T>): T {
    return value as T
}
