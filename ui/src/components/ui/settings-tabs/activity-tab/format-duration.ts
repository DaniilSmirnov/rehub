const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

/** 0 → "0m", 5400000 → "1h 30m", 90061000 → "25h 1m" */
export const formatDuration = (ms: number): string => {
  const hours = Math.floor(ms / HOUR)
  const minutes = Math.floor((ms % HOUR) / MINUTE)

  return hours ? `${hours}h ${minutes}m` : `${minutes}m`
}

export const formatPercent = (share: number): string => `${Math.round(share * 1000) / 10}%`
