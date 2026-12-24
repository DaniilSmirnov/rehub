import {errorMessage as formatCaughtError} from '../../util/validation.js'
import type {ChildProcess} from 'node:child_process'

// Keeps a set of Android emulators running for the provider. Each AVD gets a fixed console
// port, so its ADB serial (emulator-<port>) stays the same across restarts, and the provider
// picks it up like any other device. An emulator that exits is started again, which is also
// how a used one is reset: with -read-only and -no-snapshot-save, a new start boots from the
// AVD's clean state.

export const FIRST_CONSOLE_PORT = 5554
export const LAST_CONSOLE_PORT = 5682
export const BASE_ARGS = ['-no-window', '-no-audio', '-no-boot-anim', '-read-only', '-no-snapshot-save']
const MIN_BACKOFF = 1000
const MAX_BACKOFF = 60_000
// An emulator that ran this long is considered healthy, so its next exit starts the backoff over
const STABLE_RUN = 60_000

export interface EmulatorPoolOptions {
    binary: string
    avds: string[]
    extraArgs?: string[]
    firstPort?: number
}

export interface EmulatorPoolDeps {
    spawn(binary: string, args: string[]): ChildProcess
    now(): number
    setTimeout(fn: () => void, ms: number): unknown
    clearTimeout(handle: unknown): void
    log: {info(...args: unknown[]): void, warn(...args: unknown[]): void}
}

interface Slot {
    avd: string
    port: number
    child?: ChildProcess
    startedAt: number
    backoff: number
    restart?: unknown
}

export const emulatorSerial = (port: number) => `emulator-${port}`

export class EmulatorPool {
    private readonly slots: Slot[]
    private stopped = false

    constructor(private readonly options: EmulatorPoolOptions, private readonly deps: EmulatorPoolDeps) {
        const first = options.firstPort ?? FIRST_CONSOLE_PORT
        if (first % 2 !== 0) {
            throw new Error('The first emulator console port must be even')
        }
        this.slots = options.avds.map((avd, index) => ({
            avd,
            // Every emulator takes two ports: the console and ADB right after it
            port: first + index * 2,
            startedAt: 0,
            backoff: MIN_BACKOFF,
        }))
        const last = this.slots.at(-1)
        if (last && last.port > LAST_CONSOLE_PORT) {
            throw new Error(`Too many emulators: console ports end at ${LAST_CONSOLE_PORT}`)
        }
    }

    /** The serials the pool's emulators have in ADB */
    get serials(): string[] {
        return this.slots.map(slot => emulatorSerial(slot.port))
    }

    owns(serial: string): boolean {
        return this.serials.includes(serial)
    }

    start(): void {
        this.slots.forEach(slot => this.launch(slot))
    }

    private launch(slot: Slot): void {
        if (this.stopped) {
            return
        }
        const args = ['-avd', slot.avd, '-port', String(slot.port), ...BASE_ARGS, ...(this.options.extraArgs ?? [])]
        this.deps.log.info('Starting emulator %s as %s', slot.avd, emulatorSerial(slot.port))
        slot.startedAt = this.deps.now()
        let child: ChildProcess
        try {
            child = this.deps.spawn(this.options.binary, args)
        }
        catch (err: unknown) {
            this.deps.log.warn('Unable to start emulator %s: %s', slot.avd, formatCaughtError(err))
            this.scheduleRestart(slot)
            return
        }
        slot.child = child
        let exited = false
        const onExit = (reason: string) => {
            if (exited) {
                return
            }
            exited = true
            slot.child = undefined
            if (!this.stopped) {
                this.deps.log.info('Emulator %s exited (%s); starting it again', slot.avd, reason)
                this.scheduleRestart(slot)
            }
        }
        child.on('exit', (code, signal) => onExit(signal ?? `code ${code}`))
        child.on('error', (err) => onExit(formatCaughtError(err)))
    }

    private scheduleRestart(slot: Slot): void {
        if (this.deps.now() - slot.startedAt >= STABLE_RUN) {
            slot.backoff = MIN_BACKOFF
        }
        const delay = slot.backoff
        slot.backoff = Math.min(slot.backoff * 2, MAX_BACKOFF)
        slot.restart = this.deps.setTimeout(() => {
            slot.restart = undefined
            this.launch(slot)
        }, delay)
    }

    /** Stops every emulator and starts none again */
    stop(): void {
        this.stopped = true
        for (const slot of this.slots) {
            if (slot.restart !== undefined) {
                this.deps.clearTimeout(slot.restart)
            }
            slot.child?.kill('SIGTERM')
        }
    }
}
