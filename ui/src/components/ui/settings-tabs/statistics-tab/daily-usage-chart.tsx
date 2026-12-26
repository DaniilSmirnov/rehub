import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { formatDateWithLocale } from '@/lib/utils/format-date-with-locale.util'

import { useFormatDuration } from './format-duration'

import styles from './statistics-tab.module.css'

import type { DayUsage } from '@/generated/types'

const HOUR_MS = 3600 * 1000
const HEIGHT = 200
const TOP = 12
const AXIS_WIDTH = 36
const LABEL_HEIGHT = 20
const GAP = 2

/* Rounds the axis maximum up to 1, 2 or 5 times a power of ten hours */
const niceMaxHours = (hours: number): number => {
  if (hours <= 0) return 1

  const power = 10 ** Math.floor(Math.log10(hours))

  return ([1, 2, 5, 10].find((step) => step * power >= hours) ?? 10) * power
}

type DailyUsageChartProps = {
  days: DayUsage[]
}

export const DailyUsageChart = ({ days }: DailyUsageChartProps) => {
  const { t } = useTranslation()
  const formatDuration = useFormatDuration()
  const [hovered, setHovered] = useState<number | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)

  // Drawn in real pixels, so that labels keep their shape at any width
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(Math.floor(entry.contentRect.width), 240)))

    if (containerRef.current) observer.observe(containerRef.current)

    return () => observer.disconnect()
  }, [])

  const maxHours = niceMaxHours(Math.max(...days.map((day) => day.busyMs / HOUR_MS), 0))
  const plotWidth = width - AXIS_WIDTH
  const plotHeight = HEIGHT - LABEL_HEIGHT - TOP
  const columnWidth = plotWidth / Math.max(days.length, 1)
  const barWidth = Math.max(columnWidth - GAP, 1)
  const labelEvery = Math.ceil(days.length / Math.max(Math.floor(plotWidth / 56), 1))
  const ticks = [0, maxHours / 2, maxHours]
  const hoveredDay = hovered === null ? undefined : days[hovered]

  return (
    <div ref={containerRef} className={styles.chart}>
      <svg
        aria-label={t('Time in use by day')}
        className={styles.chartSvg}
        height={HEIGHT}
        role='img'
        viewBox={`0 0 ${width} ${HEIGHT}`}
        width={width}
        onMouseLeave={() => setHovered(null)}
      >
        {ticks.map((tick) => {
          const y = TOP + plotHeight - (tick / maxHours) * plotHeight

          return (
            <g key={tick}>
              <line className={styles.gridLine} x1={AXIS_WIDTH} x2={width} y1={y} y2={y} />
              <text className={styles.axisLabel} dominantBaseline='middle' textAnchor='end' x={AXIS_WIDTH - 6} y={y}>
                {t('{{hours}}h', { hours: tick })}
              </text>
            </g>
          )
        })}
        {days.map((day, index) => {
          const barHeight = (day.busyMs / HOUR_MS / maxHours) * plotHeight
          const x = AXIS_WIDTH + index * columnWidth

          return (
            <g key={day.start} onMouseEnter={() => setHovered(index)}>
              {/* The hit target is the whole column, wider and taller than the bar */}
              <rect className={styles.hitTarget} height={plotHeight + TOP} width={columnWidth} x={x} y={0} />
              {barHeight > 0 && (
                <rect
                  className={hovered === index ? styles.barActive : styles.bar}
                  height={Math.max(barHeight, 2)}
                  rx={Math.min(4, barWidth / 2)}
                  width={barWidth}
                  x={x + GAP / 2}
                  y={TOP + plotHeight - Math.max(barHeight, 2)}
                />
              )}
              {index % labelEvery === 0 && x + columnWidth / 2 + 28 <= width && (
                <text className={styles.axisLabel} textAnchor='middle' x={x + columnWidth / 2} y={HEIGHT - 4}>
                  {formatDateWithLocale(new Date(day.start), 'd MMM')}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      {hoveredDay && hovered !== null && (
        <div
          className={styles.tooltip}
          style={{ left: Math.min(Math.max(AXIS_WIDTH + (hovered + 0.5) * columnWidth, 80), width - 80) }}
        >
          <div className={styles.tooltipTitle}>{formatDateWithLocale(new Date(hoveredDay.start), 'PP')}</div>
          <div>
            {t('Time in use')}: {formatDuration(hoveredDay.busyMs)}
          </div>
          <div>
            {t('Sessions')}: {hoveredDay.sessions}
          </div>
          <div>
            {t('Active devices')}: {hoveredDay.activeDevices}
          </div>
        </div>
      )}
    </div>
  )
}
