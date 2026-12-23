import { isRecord } from '@/lib/utils/validation.util'

import type { StartScreenStreamingMessage } from './types'

export const parseScreenStartMessage = (value: unknown): StartScreenStreamingMessage | null => {
  if (!isRecord(value) || (value.codec !== undefined && value.codec !== 'h264')) return null

  const fields = ['orientation', 'realWidth', 'realHeight', 'virtualWidth', 'virtualHeight']

  if (
    fields.some(
      (key) =>
        value[key] !== undefined && (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || value[key] < 0)
    )
  )
    return null

  return {
    codec: value.codec,
    orientation: typeof value.orientation === 'number' ? value.orientation : undefined,
    realWidth: typeof value.realWidth === 'number' ? value.realWidth : undefined,
    realHeight: typeof value.realHeight === 'number' ? value.realHeight : undefined,
    virtualWidth: typeof value.virtualWidth === 'number' ? value.virtualWidth : undefined,
    virtualHeight: typeof value.virtualHeight === 'number' ? value.virtualHeight : undefined,
  }
}
