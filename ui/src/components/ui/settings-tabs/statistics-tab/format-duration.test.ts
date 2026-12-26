import { describe, expect, it } from 'vitest'

import { formatDuration, formatPercent } from './format-duration'

describe('formatDuration', () => {
  it('formats hours and minutes', () => {
    expect(formatDuration(0)).toBe('0m')
    expect(formatDuration(59 * 1000)).toBe('0m')
    expect(formatDuration(5_400_000)).toBe('1h 30m')
    expect(formatDuration(90_061_000)).toBe('25h 1m')
  })

  it('formats a share as a percent', () => {
    expect(formatPercent(0)).toBe('0%')
    expect(formatPercent(0.1234)).toBe('12.3%')
    expect(formatPercent(1)).toBe('100%')
  })
})
