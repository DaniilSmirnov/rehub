import type WebSocket from 'ws'
import type { ScrcpySession } from '../../../resources/scrcpy.js'
import type { ScrcpyStreamItem } from '../../../resources/util/scrcpy-stream.js'
interface AudioResource {startAudio?: (onItem: (item: ScrcpyStreamItem) => void) => PromiseLike<ScrcpySession>}
// One audio-only scrcpy process per device, shared by authenticated owner tabs.
// Audio uses a separate WebSocket so existing screen consumers remain compatible.
export class AudioRelay {
    declare resource: AudioResource
    declare clients: Set<WebSocket>
    declare session: ScrcpySession | null
    declare generation: number
    declare starting: boolean
    declare ready: boolean

    constructor(resource: AudioResource) {
        this.resource = resource
        this.clients = new Set()
        this.session = null
        this.generation = 0
        this.starting = false
        this.ready = false
    }

    add(ws: WebSocket) {
        this.clients.add(ws)
        const remove = () => {
            this.clients.delete(ws)
            if (!this.clients.size) {
                this.stop()
            }
        }
        ws.once('close', remove)
        ws.once('error', remove)
        if (this.ready) {
            this.banner(ws)
        }
        if (!this.session && !this.starting) {
            this.start()
        }
    }

    banner(ws: WebSocket) {
        ws.send(JSON.stringify({type: 'audio_start', codec: 'pcm-s16le', sampleRate: 48000, channels: 2}), () => {})
    }

    async start() {
        const generation = ++this.generation
        this.starting = true
        try {
            if (!this.resource.startAudio) {throw new Error('Device audio unavailable')}
            const session = await this.resource.startAudio((item ) => {
                if (generation !== this.generation) {
                    return
                }
                if (item.type === 'codec') {
                    this.ready = true
                    for (const ws of this.clients) {
                        this.banner(ws)
                    }
                }
                if (item.type !== 'packet' || item.config) {
                    return
                }
                for (const ws of this.clients) {
                    // Slow listeners reconnect explicitly, rather than building a stale audio queue.
                    if (ws.bufferedAmount > 192000) {
                        ws.close(1013, 'Audio listener too slow')
                        continue
                    }
                    if (ws.readyState === 1) {
                        ws.send(item.raw.subarray(12), {binary: true}, () => {})
                    }
                }
            })
            if (generation !== this.generation) {
                session.stop()
                return
            }
            this.session = session
            this.starting = false
            session.once('end', () => {
                if (generation === this.generation) {
                    this.close(1011, 'Device audio unavailable')
                }
            })
            if (session.ended) {
                this.close(1011, 'Device audio unavailable')
            }
        }
        catch {
            if (generation === this.generation) {
                this.close(1011, 'Device audio unavailable')
            }
        }
    }

    stop() {
        ++this.generation
        this.session?.stop()
        this.session = null
        this.starting = false
        this.ready = false
    }

    close(code = 1008, reason = 'Device session ended') {
        this.stop()
        for (const ws of this.clients) {
            ws.close(code, reason)
        }
        this.clients.clear()
    }
}
