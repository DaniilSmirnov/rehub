import { parseScreenStartMessage } from './screen-start-message'

describe('screen start metadata', () => {
  it('accepts JPEG and H264 screen banners', () => {
    expect(parseScreenStartMessage({ realWidth: 1080, realHeight: 1920, orientation: 0 })).toMatchObject({
      realWidth: 1080,
      realHeight: 1920,
    })
    expect(parseScreenStartMessage({ codec: 'h264', virtualWidth: 720, virtualHeight: 1280 })).toMatchObject({
      codec: 'h264',
      virtualWidth: 720,
    })
  })

  it.each([
    null,
    [],
    'start',
    { codec: 'unknown' },
    { realWidth: '1080' },
    { realHeight: -1 },
    { virtualHeight: Infinity },
  ])('rejects malformed metadata', (value) => {
    expect(parseScreenStartMessage(value)).toBeNull()
  })
})
