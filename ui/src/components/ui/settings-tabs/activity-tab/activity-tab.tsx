import { useMemo, useState } from 'react'
import cn from 'classnames'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { Input, Placeholder, Spinner } from '@vkontakte/vkui'
import { Icon20ListBulletOutline, Icon20StatisticsOutline, Icon28InboxOutline } from '@vkontakte/icons'

import { LocalizedPagination } from '@/components/lib/localized-pagination'
import { BaseSelect } from '@/components/lib/base-select'
import { ContentCard } from '@/components/lib/content-card'
import { ConditionalRender } from '@/components/lib/conditional-render'

import { queries } from '@/config/queries/query-key-store'
import { formatDateWithLocale } from '@/lib/utils/format-date-with-locale.util'
import { useDebounce } from '@/lib/hooks/use-debounce.hook'

import { formatDuration, formatPercent } from './format-duration'

import styles from './activity-tab.module.css'

import type { AuditEntry } from '@/generated/types'
import type { SelectOption } from '@/components/lib/base-select'

const DAY_MS = 24 * 3600 * 1000
const AUDIT_PAGE_SIZE = 50

const PERIOD_OPTIONS: SelectOption<number>[] = [
  { name: 'Last 7 days', value: 7 },
  { name: 'Last 30 days', value: 30 },
  { name: 'Last 90 days', value: 90 },
]

const formatTime = (value: string | number) => formatDateWithLocale(new Date(value), 'PP p')

const formatDetails = (entry: AuditEntry): string =>
  Object.entries(entry.details ?? {})
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : String(value)}`)
    .join('; ')

const UsageCard = () => {
  const { t } = useTranslation()
  const [days, setDays] = useState(30)
  // Rounded to the minute so that the query key does not change on every render
  const params = useMemo(() => {
    const to = Math.floor(Date.now() / 60_000) * 60_000

    return { from: new Date(to - days * DAY_MS).toISOString(), to: new Date(to).toISOString() }
  }, [days])
  const { data, isLoading } = useQuery(queries.activity.usage(params))

  return (
    <ContentCard
      before={<Icon20StatisticsOutline />}
      helpTooltipText={t('How long each device was in use and by how many people')}
      title={t('Device usage')}
      separator
    >
      <div className={styles.filters}>
        <BaseSelect
          options={PERIOD_OPTIONS.map((option) => ({ ...option, name: t(option.name) }))}
          stretched={false}
          value={days}
          onChange={(value) => setDays(Number(value))}
        />
      </div>
      <ConditionalRender conditions={[isLoading]}>
        <Spinner size='m' />
      </ConditionalRender>
      <ConditionalRender conditions={[!isLoading && !!data]}>
        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{t('Device')}</th>
                <th>{t('Sessions')}</th>
                <th>{t('Time in use')}</th>
                <th>{t('Utilization')}</th>
                <th>{t('Users')}</th>
                <th>{t('Last used')}</th>
              </tr>
            </thead>
            <tbody>
              {data?.devices.map((device) => (
                <tr key={device.serial} className={cn({ [styles.idle]: device.sessions === 0 })}>
                  <td>
                    {device.marketName || device.model || device.serial}
                    <div className={styles.details}>{device.serial}</div>
                  </td>
                  <td>{device.sessions}</td>
                  <td className={styles.nowrap}>{formatDuration(device.busyMs)}</td>
                  <td>{formatPercent(device.utilization)}</td>
                  <td>{device.users}</td>
                  <td className={styles.nowrap}>{device.lastUsedAt ? formatTime(device.lastUsedAt) : t('Not used')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{t('User')}</th>
                <th>{t('Sessions')}</th>
                <th>{t('Time in use')}</th>
                <th>{t('Devices')}</th>
              </tr>
            </thead>
            <tbody>
              {data?.users.map((user) => (
                <tr key={user.email}>
                  <td>{user.email}</td>
                  <td>{user.sessions}</td>
                  <td className={styles.nowrap}>{formatDuration(user.busyMs)}</td>
                  <td>{user.devices}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ConditionalRender>
    </ContentCard>
  )
}

const AuditCard = () => {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [serial, setSerial] = useState('')
  const [action, setAction] = useState('')
  const [page, setPage] = useState(1)
  // A string, so that the debounced value only changes when the text does
  const filtersKey = useDebounce(JSON.stringify([email.trim(), serial.trim(), action.trim()]), 400)
  const [filterEmail, filterSerial, filterAction] = JSON.parse(filtersKey) as string[]
  const params = {
    ...(filterEmail && { email: filterEmail }),
    ...(filterSerial && { serial: filterSerial }),
    ...(filterAction && { action: filterAction }),
    limit: AUDIT_PAGE_SIZE,
    offset: (page - 1) * AUDIT_PAGE_SIZE,
  }
  const { data, isLoading } = useQuery(queries.activity.audit(params))
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / AUDIT_PAGE_SIZE))

  const filter = (setter: (value: string) => void) => (value: string) => {
    setter(value)
    setPage(1)
  }

  return (
    <ContentCard
      before={<Icon20ListBulletOutline />}
      helpTooltipText={t('Device sessions, device commands and account changes, newest first')}
      title={t('Audit log')}
      separator
    >
      <div className={styles.filters}>
        <Input
          className={styles.filter}
          placeholder={t('User email')}
          value={email}
          onChange={(event) => filter(setEmail)(event.target.value)}
        />
        <Input
          className={styles.filter}
          placeholder={t('Device serial')}
          value={serial}
          onChange={(event) => filter(setSerial)(event.target.value)}
        />
        <Input
          className={styles.filter}
          placeholder={t('Action, e.g. shell.')}
          value={action}
          onChange={(event) => filter(setAction)(event.target.value)}
        />
      </div>
      <ConditionalRender conditions={[isLoading]}>
        <Spinner size='m' />
      </ConditionalRender>
      <ConditionalRender conditions={[!isLoading && !data?.entries.length]}>
        <Placeholder icon={<Icon28InboxOutline />}>{t('Empty')}</Placeholder>
      </ConditionalRender>
      <ConditionalRender conditions={[!!data?.entries.length]}>
        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{t('Time')}</th>
                <th>{t('User')}</th>
                <th>{t('Action')}</th>
                <th>{t('Device')}</th>
                <th>{t('Details')}</th>
              </tr>
            </thead>
            <tbody>
              {data?.entries.map((entry) => (
                <tr key={entry.id} className={cn({ [styles.failed]: entry.success === false })}>
                  <td className={styles.nowrap}>{formatTime(entry.timestamp)}</td>
                  <td>{entry.actor?.email ?? '—'}</td>
                  <td>{entry.action}</td>
                  <td>{entry.deviceSerial ?? entry.target ?? ''}</td>
                  <td className={styles.details}>{formatDetails(entry)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className={styles.pagination}>
          <LocalizedPagination
            boundaryCount={1}
            currentPage={page}
            navigationButtonsStyle='both'
            siblingCount={2}
            totalPages={totalPages}
            onChange={setPage}
          />
        </div>
      </ConditionalRender>
    </ContentCard>
  )
}

export const ActivityTab = () => (
  <div className={styles.activityTab}>
    <UsageCard />
    <AuditCard />
  </div>
)
