export type StartScreenStreamingMessage = {
  codec?: 'h264'
  orientation?: number
  realHeight?: number
  realWidth?: number
  virtualHeight?: number
  virtualWidth?: number
}

export type ElementBoundSize = {
  width: number
  height: number
}
