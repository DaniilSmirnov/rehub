import { useTranslation } from 'react-i18next'

import { useFormatDuration } from './format-duration'

import styles from './statistics-tab.module.css'

// 1970-01-05 was a Monday: the weekday names come from the browser in the app's language
const MONDAY = Date.UTC(1970, 0, 5)
const DAY_MS = 24 * 3600 * 1000
const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
const WEEKDAYS = Array.from({ length: 7 }, (_, weekday) => weekday)

type PeakHoursHeatmapProps = {
  /** Busy time by weekday (0 is Monday) and hour */
  hourly: number[][]
}

export const PeakHoursHeatmap = ({ hourly }: PeakHoursHeatmapProps) => {
  const { t, i18n } = useTranslation()
  const formatDuration = useFormatDuration()
  const weekdayFormat = new Intl.DateTimeFormat(i18n.language, { weekday: 'short', timeZone: 'UTC' })
  const max = Math.max(...hourly.flat(), 0)

  return (
    <div className={styles.heatmapWrapper}>
      <div aria-label={t('Peak hours')} className={styles.heatmap} role='table'>
        <div className={styles.heatmapRow} role='row'>
          <span className={styles.heatmapCorner} role='columnheader' />
          {HOURS.map((hour) => (
            <span key={hour} className={styles.heatmapHour} role='columnheader'>
              {hour % 3 === 0 ? hour : ''}
            </span>
          ))}
        </div>
        {WEEKDAYS.map((weekday) => {
          const hours = hourly[weekday] ?? []
          const weekdayName = weekdayFormat.format(new Date(MONDAY + weekday * DAY_MS))

          return (
            <div key={weekday} className={styles.heatmapRow} role='row'>
              <span className={styles.heatmapWeekday} role='rowheader'>
                {weekdayName}
              </span>
              {HOURS.map((hour) => {
                const busyMs = hours[hour] ?? 0
                const share = max ? busyMs / max : 0
                const label = `${weekdayName} ${hour}:00–${hour + 1}:00 — ${formatDuration(busyMs)}`

                return (
                  <span
                    key={hour}
                    aria-label={label}
                    className={styles.heatmapCell}
                    role='cell'
                    title={label}
                    style={{
                      // One hue, light to dark: an empty hour keeps only a faint tint
                      backgroundColor: `color-mix(in srgb, var(--vkui--color_background_accent) ${Math.round(8 + share * 92)}%, transparent)`,
                    }}
                  />
                )
              })}
            </div>
          )
        })}
      </div>
      <div className={styles.heatmapLegend}>
        <span>{t('Less')}</span>
        {[0, 0.25, 0.5, 0.75, 1].map((share) => (
          <span
            key={share}
            className={styles.heatmapLegendCell}
            style={{
              backgroundColor: `color-mix(in srgb, var(--vkui--color_background_accent) ${Math.round(8 + share * 92)}%, transparent)`,
            }}
          />
        ))}
        <span>{t('More')}</span>
      </div>
    </div>
  )
}
