export type AudioStatus = 'off' | 'connecting' | 'playing' | 'error'

// scrcpy raw audio: signed little-endian 16-bit PCM, stereo, 48 kHz.
export class DeviceAudio {
  private socket: WebSocket | null = null
  private context: AudioContext | null = null
  private sources = new Set<AudioBufferSourceNode>()
  private nextTime = 0
  private ready = false
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly onStatus: (status: AudioStatus) => void) {}

  start(url: string, token: string): void {
    this.stop()
    this.onStatus('connecting')

    try {
      // Called directly from a click to satisfy browser autoplay policies.
      const context = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 })

      this.context = context
      void context.resume().catch(() => {
        if (this.context === context) this.fail()
      })

      const endpoint = new URL(url, window.location.href)

      endpoint.searchParams.set('audio', '1')
      const socket = new WebSocket(endpoint.toString(), `access_token.${token}`)

      this.socket = socket
      socket.binaryType = 'arraybuffer'
      this.timer = setTimeout(() => this.fail(), 15000)
      socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
        if (this.socket !== socket) return

        if (typeof data === 'string') {
          try {
            const message = JSON.parse(data)

            if (message.type === 'auth_error') this.fail()

            if (message.type === 'audio_start') {
              if (message.codec !== 'pcm-s16le' || message.channels !== 2 || message.sampleRate !== 48000) {
                this.fail()

                return
              }

              this.ready = true

              if (this.timer) clearTimeout(this.timer)
              this.timer = null
              this.onStatus('playing')
            }
          } catch {
            this.fail()
          }

          return
        }

        if (this.ready) this.play(data)
      }

      socket.onclose = () => {
        if (this.socket === socket) this.fail()
      }

      socket.onerror = () => {
        if (this.socket === socket) this.fail()
      }
    } catch {
      this.fail()
    }
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const socket = this.socket

    this.socket = null

    if (socket) {
      socket.onclose = null
      socket.onerror = null
      socket.onmessage = null
      socket.close()
    }

    for (const source of this.sources) {
      source.stop()
      source.disconnect()
    }

    this.sources.clear()

    if (this.context) void this.context.close().catch(() => {})
    this.context = null
    this.nextTime = 0
    this.ready = false
    this.onStatus('off')
  }

  private fail(): void {
    this.stop()
    this.onStatus('error')
  }

  private play(data: ArrayBuffer): void {
    const context = this.context

    if (!context || context.state !== 'running' || !data.byteLength || data.byteLength % 4) return

    // Bound playback latency. TCP bursts must not produce seconds of old sound.
    if (this.nextTime > context.currentTime + 0.25) return

    const frames = data.byteLength / 4
    const buffer = context.createBuffer(2, frames, 48000)
    const view = new DataView(data)

    for (let channel = 0; channel < 2; channel++) {
      const output = buffer.getChannelData(channel)

      for (let frame = 0; frame < frames; frame++) {
        output[frame] = view.getInt16(frame * 4 + channel * 2, true) / 32768
      }
    }

    const source = context.createBufferSource()

    source.buffer = buffer
    source.connect(context.destination)
    this.sources.add(source)
    source.onended = () => {
      this.sources.delete(source)
      source.disconnect()
    }

    this.nextTime = Math.max(this.nextTime, context.currentTime + 0.04)
    source.start(this.nextTime)
    this.nextTime += buffer.duration
  }
}
