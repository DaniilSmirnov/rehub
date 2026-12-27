import { afterEach, describe, expect, it, vi } from 'vitest'
import { observable, runInAction } from 'mobx'

vi.mock('@/store/device-by-serial-store', () => ({ ['DeviceBySerialStore']: class {} }))
vi.mock('@/store/device-error-modal-store', () => ({ deviceErrorModalStore: { setError: vi.fn() } }))
vi.mock('@/store/auth-store', () => ({ authStore: { jwt: 'jwt' } }))
vi.mock('@/config/inversify/decorators', () => ({ deviceConnectionRequired: () => () => {} }))

import { DeviceScreenStore } from './device-screen-store'

import type { DeviceBySerialStore } from '@/store/device-by-serial-store'

// Exercise the renderer without starting device sessions or network connections.
interface Renderer {
  canvasWrapper: { ownerDocument: { defaultView: Window; visibilityState?: string } }
  pendingFrame: VideoFrame | null
  animationFrame: number | null
  animationWindow: Window | null
  disposed: boolean
  h264Decoder: null
  renderImage: ReturnType<typeof vi.fn>
  updateBounds: ReturnType<typeof vi.fn>
  determineAspectRatioMode: ReturnType<typeof vi.fn>
  onDecodedFrame(frame: VideoFrame): void
  refreshRenderingWindow(): void
  closeH264Decoder(): void
}

const renderer = (): Renderer =>
  Object.assign(Object.create(DeviceScreenStore.prototype), {
    canvasWrapper: { ownerDocument: { defaultView: window } },
    pendingFrame: null,
    animationFrame: null,
    animationWindow: null,
    disposed: false,
    h264Decoder: null,
    renderImage: vi.fn(),
    updateBounds: vi.fn(),
    determineAspectRatioMode: vi.fn(),
  })

describe('screen rendering across PiP windows', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('moves a queued frame from the hidden opener to the PiP animation clock', async () => {
    const openerRequest = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
    const openerCancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    const pipRequest = vi.fn().mockReturnValue(2)
    const pip = { requestAnimationFrame: pipRequest, cancelAnimationFrame: vi.fn() } as unknown as Window
    const frame = { close: vi.fn() } as unknown as VideoFrame
    const image = { close: vi.fn() }

    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(image))
    const store = renderer()

    store.onDecodedFrame(frame)
    expect(openerRequest).toHaveBeenCalledOnce()
    store.canvasWrapper = { ownerDocument: { defaultView: pip } }
    store.refreshRenderingWindow()
    expect(openerCancel).toHaveBeenCalledWith(1)
    expect(pipRequest).toHaveBeenCalledOnce()
    pipRequest.mock.calls[0][0](0)
    await vi.waitFor(() => expect(store.renderImage).toHaveBeenCalledWith(image))
    expect(frame.close).toHaveBeenCalledOnce()
  })

  it('drops stale frames and renders only the latest queued frame', async () => {
    const request = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
    const first = { close: vi.fn() } as unknown as VideoFrame
    const latest = { close: vi.fn() } as unknown as VideoFrame
    const createBitmap = vi.fn().mockResolvedValue({ close: vi.fn() })

    vi.stubGlobal('createImageBitmap', createBitmap)
    const store = renderer()

    store.onDecodedFrame(first)
    store.onDecodedFrame(latest)
    expect(first.close).toHaveBeenCalledOnce()
    expect(request).toHaveBeenCalledOnce()
    request.mock.calls[0][0](0)
    await vi.waitFor(() => expect(latest.close).toHaveBeenCalledOnce())
    expect(createBitmap).toHaveBeenCalledWith(latest)
  })

  it('cancels pending rendering and releases the queued frame on teardown', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    const frame = { close: vi.fn() } as unknown as VideoFrame
    const store = renderer()

    store.onDecodedFrame(frame)
    store.closeH264Decoder()
    expect(cancel).toHaveBeenCalledWith(1)
    expect(frame.close).toHaveBeenCalledOnce()
    expect(store.pendingFrame).toBeNull()
  })
})

describe('screen stream refused by the device', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('does not reconnect on every device update after a refusal, only once the holder changes', async () => {
    const sockets: {
      readyState: number
      onopen: (() => void) | null
      onclose: ((event: Partial<CloseEvent>) => void) | null
    }[] = []

    class FakeSocket {
      readyState = 1
      onopen: (() => void) | null = null
      onclose: ((event: Partial<CloseEvent>) => void) | null = null
      constructor() {
        sockets.push(this)
      }
    }

    vi.stubGlobal('WebSocket', Object.assign(FakeSocket, { ['OPEN']: 1 }))
    const device = observable({ display: { url: 'ws://screen' }, owner: { email: 'other' }, battery: 50 })
    const bySerial = {
      session: { ready: true, silent: false },
      deviceQueryResult: () => ({ data: device }),
    } as unknown as DeviceBySerialStore
    const store = new DeviceScreenStore(bySerial)
    const canvas = { getContext: () => null } as unknown as HTMLCanvasElement

    await store.startScreenStreaming(canvas, {} as HTMLDivElement)
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    sockets[0].onopen?.()
    await new Promise((resolve) => setTimeout(resolve, 0))
    sockets[0].readyState = 3
    sockets[0].onclose?.({ code: 1008, wasClean: true })
    await new Promise((resolve) => setTimeout(resolve, 0))

    runInAction(() => {
      device.battery = 40
    })
    runInAction(() => {
      device.battery = 30
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(sockets).toHaveLength(1)

    runInAction(() => {
      device.owner.email = 'admin'
    })
    await vi.waitFor(() => expect(sockets).toHaveLength(2))
    store.stopScreenStreaming()
  })
})
