/** Typed event overloads for the legacy eventemitter3 runtime. */
export interface ListenerRegistration<Events extends {[K in keyof Events]: unknown[]}, Self> {
    <K extends keyof Events>(event: K, handler: (...args: Events[K]) => void, context?: unknown): Self
    (event: string | symbol, handler: Function, context?: unknown): Self
}
