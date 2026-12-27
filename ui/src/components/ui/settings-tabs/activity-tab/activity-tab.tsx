import { useState } from 'react'
import cn from 'classnames'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { Input, Placeholder, Spinner } from '@vkontakte/vkui'
import { Icon20HistoryBackwardOutline, Icon28InboxOutline } from '@vkontakte/icons'

import { LocalizedPagination } from '@/components/lib/localized-pagination'
import { ContentCard } from '@/components/lib/content-card'
import { ConditionalRender } from '@/components/lib/conditional-render'

import { queries } from '@/config/queries/query-key-store'
import { formatDateWithLocale } from '@/lib/utils/format-date-with-locale.util'
import { useDebounce } from '@/lib/hooks/use-debounce.hook'

import styles from './activity-tab.module.css'

import type { AuditEntry } from '@/generated/types'

const AUDIT_PAGE_SIZE = 50

const formatTime = (value: string | number) => formatDateWithLocale(new Date(value), 'PP p')

const formatDetails = (entry: AuditEntry): string =>
  Object.entries(entry.details ?? {})
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : String(value)}`)
    .join('; ')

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
      before={<Icon20HistoryBackwardOutline />}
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
                  <td className={cn(styles.nowrap, styles.time)}>{formatTime(entry.timestamp)}</td>
                  <td>{entry.actor?.email ?? '—'}</td>
                  <td className={styles.action}>{entry.action}</td>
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
    <AuditCard />
  </div>
)
