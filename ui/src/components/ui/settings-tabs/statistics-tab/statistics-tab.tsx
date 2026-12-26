import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { Input, Placeholder, SegmentedControl, Spinner } from '@vkontakte/vkui'
import {
  Icon20CalendarOutline,
  Icon20FireAltOutline,
  Icon20SmartphoneOutline,
  Icon20StatisticsOutline,
  Icon20UsersOutline,
  Icon28InboxOutline,
} from '@vkontakte/icons'

import { ContentCard } from '@/components/lib/content-card'

import { queries } from '@/config/queries/query-key-store'

import { formatPercent, useFormatDuration } from './format-duration'
import { DailyUsageChart } from './daily-usage-chart'
import { PeakHoursHeatmap } from './peak-hours-heatmap'
import { DeviceUsageTable, ModelUsageTable, UserUsageTable } from './usage-tables'

import styles from './statistics-tab.module.css'

const DAY_MS = 24 * 3600 * 1000
const PRESETS = ['day', 'week', 'month', 'quarter', 'custom'] as const
const PRESET_DAYS = { day: 1, week: 7, month: 30, quarter: 90 }

type Preset = (typeof PRESETS)[number]

const toDateInput = (time: number) => {
  const date = new Date(time)

  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

// A date input gives YYYY-MM-DD: read it as a local day
const fromDateInput = (value: string, endOfDay = false): number | undefined => {
  const [year, month, day] = value.split('-').map(Number)

  if (!year || !month || !day) return undefined

  return endOfDay ? new Date(year, month - 1, day + 1).getTime() - 1 : new Date(year, month - 1, day).getTime()
}

const SummaryTile = ({ title, value, hint }: { title: string; value: string; hint?: string }) => (
  <div className={styles.tile}>
    <div className={styles.tileTitle}>{title}</div>
    <div className={styles.tileValue}>{value}</div>
    {hint && <div className={styles.tileHint}>{hint}</div>}
  </div>
)

export const StatisticsTab = () => {
  const { t } = useTranslation()
  const formatDuration = useFormatDuration()
  const [preset, setPreset] = useState<Preset>('month')
  const [customFrom, setCustomFrom] = useState(() => toDateInput(Date.now() - 30 * DAY_MS))
  const [customTo, setCustomTo] = useState(() => toDateInput(Date.now()))

  const params = useMemo(() => {
    // Rounded to the minute so that the query key does not change on every render
    const now = Math.floor(Date.now() / 60_000) * 60_000
    const tzOffset = -new Date().getTimezoneOffset()

    if (preset !== 'custom') {
      return {
        from: new Date(now - PRESET_DAYS[preset] * DAY_MS).toISOString(),
        to: new Date(now).toISOString(),
        tzOffset,
      }
    }

    const from = fromDateInput(customFrom) ?? now - 30 * DAY_MS
    const to = Math.min(fromDateInput(customTo, true) ?? now, now)

    return { from: new Date(Math.min(from, to)).toISOString(), to: new Date(to).toISOString(), tzOffset }
  }, [preset, customFrom, customTo])

  const { data, isLoading, isError } = useQuery(queries.activity.usage(params))
  const fileSuffix = `${params.from.slice(0, 10)}_${params.to.slice(0, 10)}`
  const summary = data?.summary

  const presetLabels: Record<Preset, string> = {
    day: t('24 hours'),
    week: t('7 days'),
    month: t('30 days'),
    quarter: t('90 days'),
    custom: t('Custom period'),
  }

  return (
    <div className={styles.statisticsTab}>
      <div className={styles.periodBar}>
        <div className={styles.presets}>
          <SegmentedControl
            options={PRESETS.map((value) => ({ value, label: presetLabels[value] }))}
            size='m'
            value={preset}
            onChange={(value) => setPreset(value as Preset)}
          />
        </div>
        {preset === 'custom' && (
          <div className={styles.customPeriod}>
            <Input
              aria-label={t('From')}
              max={customTo}
              type='date'
              value={customFrom}
              onChange={(event) => setCustomFrom(event.target.value)}
            />
            <span>—</span>
            <Input
              aria-label={t('To')}
              max={toDateInput(Date.now())}
              min={customFrom}
              type='date'
              value={customTo}
              onChange={(event) => setCustomTo(event.target.value)}
            />
          </div>
        )}
      </div>

      {isLoading && <Spinner size='l' />}
      {isError && <Placeholder icon={<Icon28InboxOutline />}>{t('Could not load statistics')}</Placeholder>}

      {data && summary && (
        <>
          <div className={styles.tiles}>
            <SummaryTile title={t('Time in use')} value={formatDuration(summary.busyMs)} />
            <SummaryTile title={t('Sessions')} value={String(summary.sessions)} />
            <SummaryTile
              hint={t('Share of the period the devices were in use')}
              title={t('Fleet utilization')}
              value={formatPercent(summary.utilization)}
            />
            <SummaryTile
              hint={t('{{count}} idle', { count: summary.devices - summary.activeDevices })}
              title={t('Active devices')}
              value={`${summary.activeDevices} / ${summary.devices}`}
            />
            <SummaryTile title={t('Active users')} value={String(summary.activeUsers)} />
            <SummaryTile
              title={t('Average session')}
              value={formatDuration(summary.sessions ? summary.busyMs / summary.sessions : 0)}
            />
          </div>

          <div className={styles.chartsRow}>
            <ContentCard before={<Icon20CalendarOutline />} title={t('Time in use by day')} separator>
              {data.daily.length ? (
                <DailyUsageChart days={data.daily} />
              ) : (
                <div className={styles.empty}>{t('The period is too long to show by day')}</div>
              )}
            </ContentCard>
            <ContentCard
              before={<Icon20FireAltOutline />}
              helpTooltipText={t('When devices are in use, by weekday and hour, in your time zone')}
              title={t('Peak hours')}
              separator
            >
              <PeakHoursHeatmap hourly={data.hourly} />
            </ContentCard>
          </div>

          <ContentCard
            before={<Icon20SmartphoneOutline />}
            helpTooltipText={t('How long each device was in use and by how many people')}
            title={t('Devices')}
            separator
          >
            <DeviceUsageTable devices={data.devices} fileName={`device-usage_${fileSuffix}.csv`} />
          </ContentCard>

          <div className={styles.chartsRow}>
            <ContentCard before={<Icon20StatisticsOutline />} title={t('By model')} separator>
              <ModelUsageTable models={data.models} />
            </ContentCard>
            <ContentCard before={<Icon20UsersOutline />} title={t('Users')} separator>
              <UserUsageTable fileName={`user-usage_${fileSuffix}.csv`} users={data.users} />
            </ContentCard>
          </div>
        </>
      )}
    </div>
  )
}
