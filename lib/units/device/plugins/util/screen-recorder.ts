// Records the screen with the device's own `screenrecord`. It stops by itself after
// SEGMENT_SECONDS, so a longer recording is a chain of segments, each a playable MP4.
// The segments stay on the device until the recording stops; then they are uploaded and removed.

export const SEGMENT_SECONDS = 180
export const DEFAULT_BIT_RATE = 4_000_000
export const MAX_BIT_RATE = 20_000_000
export const DEFAULT_MAX_DURATION = 30 * 60
export const MAX_DURATION = 2 * 60 * 60
export const RECORDING_DIR = '/data/local/tmp'

export interface RecorderDeps {
    /** Runs a command on the device and resolves when it exits. */
    run(argv: string[]): Promise<string>
    /** Uploads a file from the device and removes it there. */
    upload(remotePath: string, name: string): Promise<{href: string, name: string}>
    remove(remotePath: string): Promise<unknown>
    now(): number
    sleep(ms: number): Promise<void>
}

export interface RecordedFile {
    href: string
    name: string
}

export class RecorderError extends Error {}

const KILL = ['sh', '-c', 'kill -INT $(pidof screenrecord) 2>/dev/null; true']

const clamp = (value: number | undefined, fallback: number, max: number) =>
    value && value > 0 ? Math.min(Math.round(value), max) : fallback

export class ScreenRecorder {
    private active: {
        id: string
        segments: string[]
        stopping: boolean
        loop: Promise<void>
        deadline: number
    } | null = null

    constructor(private readonly serial: string, private readonly deps: RecorderDeps) {}

    get recording(): boolean {
        return !!this.active
    }

    start(options: {bitRate?: number, maxDuration?: number} = {}): void {
        if (this.active) {
            throw new RecorderError('A recording is already running')
        }
        const bitRate = clamp(options.bitRate, DEFAULT_BIT_RATE, MAX_BIT_RATE)
        const maxDuration = clamp(options.maxDuration, DEFAULT_MAX_DURATION, MAX_DURATION)
        const id = String(this.deps.now())
        const active = {
            id,
            segments: [] as string[],
            stopping: false,
            loop: Promise.resolve(),
            deadline: this.deps.now() + maxDuration * 1000,
        }
        this.active = active
        active.loop = (async() => {
            while (!active.stopping) {
                const left = Math.ceil((active.deadline - this.deps.now()) / 1000)
                if (left <= 0) {
                    break
                }
                const segment = `${RECORDING_DIR}/devicehub-record-${id}-${active.segments.length}.mp4`
                active.segments.push(segment)
                await this.deps.run([
                    'screenrecord',
                    '--bit-rate', String(bitRate),
                    '--time-limit', String(Math.min(SEGMENT_SECONDS, left)),
                    segment,
                ]).catch(() => {
                    // A segment that failed to start ends the recording rather than spin
                    active.stopping = true
                })
            }
        })()
    }

    /** Stops the recording and uploads its segments, oldest first. */
    async stop(): Promise<RecordedFile[]> {
        const active = this.active
        if (!active) {
            throw new RecorderError('No recording is running')
        }
        await this.halt(active)
        const files: RecordedFile[] = []
        for (const [index, segment] of active.segments.entries()) {
            const name = `${this.serial}-${active.id}-${index + 1}.mp4`
            try {
                files.push(await this.deps.upload(segment, name))
            }
            catch {
                // An empty or missing segment (stopped right after it began) is skipped
                await this.deps.remove(segment).catch(() => {})
            }
        }
        if (!files.length) {
            throw new RecorderError('Nothing was recorded; the screen may be protected')
        }
        return files
    }

    /** Stops without uploading, e.g. when the user releases the device. */
    async discard(): Promise<void> {
        const active = this.active
        if (!active) {
            return
        }
        await this.halt(active)
        for (const segment of active.segments) {
            await this.deps.remove(segment).catch(() => {})
        }
    }

    // SIGINT lets screenrecord finish the MP4 so that the last segment plays. Sent again until the
    // loop ends, in case a segment was just starting when the first one went out
    private async halt(active: {stopping: boolean, loop: Promise<void>}): Promise<void> {
        active.stopping = true
        let ended = false
        void active.loop.then(() => {
            ended = true
        })
        while (!ended) {
            await this.deps.run(KILL).catch(() => {})
            await Promise.race([active.loop, this.deps.sleep(1000)])
        }
        this.active = null
    }
}
