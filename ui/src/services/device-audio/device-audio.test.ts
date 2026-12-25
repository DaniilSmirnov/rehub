import { afterEach, describe, expect, it, vi } from 'vitest'

import { DeviceAudio } from './device-audio'

const setup = () => {
  const socket = {
    close: vi.fn(),
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onclose: null as (() => void) | null,
    onerror: null as (() => void) | null,
  }
  const sources: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = []
  const buffers: Float32Array[][] = []
  const context = {
    currentTime: 1,
    state: 'running',
    destination: {},
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    createBuffer: (channels: number, frames: number, rate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(frames))
      buffers.push(data)

      return { duration: frames / rate, getChannelData: (channel: number) => data[channel] }
    },
    createBufferSource: () => {
      const source = {
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        buffer: null,
        onended: null,
      }
      sources.push(source)

      return source
    },
  }
  const createSocket = vi.fn(function createSocketMock() {
    return socket
  })
  vi.stubGlobal('WebSocket', createSocket)
  vi.stubGlobal(
    'AudioContext',
    vi.fn(function createContextMock() {
      return context
    })
  )
  const status = vi.fn()
  const audio = new DeviceAudio(status)
  const message = (data: unknown) => socket.onmessage?.({ data })
  const ready = () =>
    message(JSON.stringify({ type: 'audio_start', codec: 'pcm-s16le', sampleRate: 48000, channels: 2 }))

  return { audio, socket, context, sources, buffers, createSocket, status, message, ready }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('device audio playback', () => {
  it('authenticates separately, converts signed stereo PCM and releases resources', () => {
    const { audio, socket, context, sources, buffers, createSocket, status, message, ready } = setup()
    audio.start('wss://example.test/screen?existing=1', 'token')
    expect(createSocket).toHaveBeenCalledWith('wss://example.test/screen?existing=1&audio=1', 'access_token.token')
    expect(context.resume).toHaveBeenCalled()
    message(new Uint8Array([0, 128, 255, 127]).buffer)
    expect(sources).toHaveLength(0)
    ready()
    message(new Uint8Array([0, 128, 255, 127]).buffer)
    expect(buffers[0][0][0]).toBe(-1)
    expect(buffers[0][1][0]).toBeCloseTo(32767 / 32768)
    expect(sources[0].start).toHaveBeenCalledWith(1.04)
    expect(status).toHaveBeenLastCalledWith('playing')
    audio.stop()
    expect(sources[0].stop).toHaveBeenCalled()
    expect(context.close).toHaveBeenCalled()
    expect(socket.close).toHaveBeenCalled()
    expect(status).toHaveBeenLastCalledWith('off')
  })

  it('bounds latency and rejects incomplete stereo samples', () => {
    const { audio, context, sources, message, ready } = setup()
    audio.start('wss://example.test/screen', 'token')
    ready()
    message(new ArrayBuffer(3))
    expect(sources).toHaveLength(0)

    for (let i = 0; i < 20; i++) message(new ArrayBuffer(4800 * 4))
    expect(sources).toHaveLength(3)
    context.currentTime = 3
    message(new ArrayBuffer(4800 * 4))
    expect(sources[3].start).toHaveBeenCalledWith(3.04)
    audio.stop()
  })

  it('cleans up on capture failure and startup timeout', () => {
    vi.useFakeTimers()
    const { audio, socket, context, status } = setup()
    audio.start('wss://example.test/screen', 'token')
    socket.onclose?.()
    expect(context.close).toHaveBeenCalled()
    expect(status).toHaveBeenLastCalledWith('error')
    audio.start('wss://example.test/screen', 'token')
    vi.advanceTimersByTime(15000)
    expect(socket.close).toHaveBeenCalledTimes(2)
    expect(status).toHaveBeenLastCalledWith('error')
    audio.stop()
  })
})
