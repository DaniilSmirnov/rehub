import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

type DurationLabels = {
  hoursMinutes: (hours: number, minutes: number) => string
  minutes: (minutes: number) => string
}

const ENGLISH_LABELS: DurationLabels = {
  hoursMinutes: (hours, minutes) => `${hours}h ${minutes}m`,
  minutes: (minutes) => `${minutes}m`,
}

/** 0 → "0m", 5400000 → "1h 30m", 90061000 → "25h 1m" */
export const formatDuration = (ms: number, labels: DurationLabels = ENGLISH_LABELS): string => {
  const hours = Math.floor(ms / HOUR)
  const minutes = Math.floor((ms % HOUR) / MINUTE)

  return hours ? labels.hoursMinutes(hours, minutes) : labels.minutes(minutes)
}

/** formatDuration with units in the app's language */
export const useFormatDuration = () => {
  const { t } = useTranslation()

  return useCallback(
    (ms: number) =>
      formatDuration(ms, {
        hoursMinutes: (hours, minutes) => t('{{hours}}h {{minutes}}m', { hours, minutes }),
        minutes: (minutes) => t('{{minutes}}m', { minutes }),
      }),
    [t]
  )
}

/** Hours with up to two decimals, for a spreadsheet */
export const toHours = (ms: number): number => Math.round((ms / HOUR) * 100) / 100

export const formatPercent = (share: number): string => `${Math.round(share * 1000) / 10}%`
