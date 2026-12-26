import { useState } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useInjection } from 'inversify-react'
import { observer } from 'mobx-react-lite'
import { Button, Popover, Spinner } from '@vkontakte/vkui'
import { Icon20InfoCircleOutline } from '@vkontakte/icons'

import { errorMessage, isRecord } from '@/lib/utils/validation.util'
import { openstfApiClient } from '@/api/openstf-api/openstf-api-client'
import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import styles from './device-diagnostics.module.css'

type Diagnostics = {
  serial: string
  reason: string | null
  status: string
  nextRetryAt: number | null
  canRetry: boolean
  retryBlockedReason: string | null
  inProgress: boolean
  history: { at: number; status: string; detail: string }[]
}

const reasonKeys: Record<string, string> = {
  ['ios_disconnected']: 'iOS device is no longer detected',
  ['ios_worker_error']: 'iOS worker or WebDriverAgent failed',
  ['connection_lost']: 'Device disappeared from ADB',
  offline: 'ADB transport is offline',
  unauthorized: 'USB debugging authorization is required',
  ['healthcheck_failed']: 'Device stopped responding to health checks',
  ['worker_failed']: 'Device worker failed',
  ['worker_timeout']: 'Device worker startup timed out',
  ['manual_failed']: 'Manual recovery failed',
}
const statusKeys: Record<string, string> = {
  ready: 'Ready',
  starting: 'Preparing',
  waiting: 'Waiting for recovery',
  recovering: 'Reconnecting',
  disconnected: 'Disconnected',
}
const errorText = (error: unknown, fallback: string) => {
  if (isRecord(error) && isRecord(error.data) && typeof error.data.description === 'string') {
    return error.data.description || errorMessage(error, fallback)
  }

  return errorMessage(error, fallback)
}

const DiagnosticsPanel = ({ serial }: { serial: string }) => {
  const { t } = useTranslation()
  const path = `/devices/${encodeURIComponent(serial)}`
  const query = useQuery({
    queryKey: ['device-diagnostics', path],
    queryFn: async () =>
      (await openstfApiClient.get<{ diagnostics: Diagnostics }>(`${path}/diagnostics`)).data.diagnostics,
    refetchInterval: (currentQuery) => (currentQuery.state.status === 'error' ? false : 5000),
    retry: false,
  })
  const retry = useMutation({
    mutationFn: () => openstfApiClient.post(`${path}/reconnect`),
    onSuccess: () => {
      void query.refetch()
    },
  })
  const data = query.data
  const formatDetail = (detail: string) => {
    const attempt = detail.match(/^Recovery attempt (\d+)( started|: transport restored|: failed)$/)

    if (attempt) return t(`Recovery attempt {{attempt}}${attempt[2]}`, { attempt: attempt[1] })
    const health = detail.match(/^(\d+) health checks failed$/)

    if (health) return t('{{count}} health checks failed', { count: Number(health[1]) })

    return t(detail)
  }

  const formatTime = (at: number) => new Date(at).toLocaleString()

  return (
    <section aria-label={t('Device diagnostics')} className={styles.panel}>
      <h3>{t('Device diagnostics')}</h3>
      <div className={styles.serial}>{serial}</div>
      {query.isLoading && <Spinner size='m' />}
      {query.isError && <p role='alert'>{t(errorText(query.error, 'Diagnostics are unavailable'))}</p>}
      {data && (
        <>
          <dl className={styles.summary}>
            <dt>{t('Status')}</dt>
            <dd>{t(statusKeys[data.status] || data.status)}</dd>
            <dt>{t('Last disconnect reason')}</dt>
            <dd>{data.reason ? t(reasonKeys[data.reason] || data.reason) : t('No failures recorded')}</dd>
            {data.nextRetryAt && (
              <>
                <dt>{t('Next recovery attempt')}</dt>
                <dd>{formatTime(data.nextRetryAt)}</dd>
              </>
            )}
          </dl>
          <Button
            disabled={!data.canRetry || retry.isPending || query.isError}
            loading={retry.isPending || data.inProgress}
            onClick={() => retry.mutate()}
          >
            {t('Retry connection')}
          </Button>
          {data.retryBlockedReason && <p>{t(data.retryBlockedReason)}</p>}
          {retry.isError && <p role='alert'>{t(errorText(retry.error, 'Recovery failed'))}</p>}
          {retry.isSuccess && <p role='status'>{t('Recovery requested')}</p>}
          <h4>{t('Recovery history')}</h4>
          <p className={styles.hint}>{t('Last 50 events since provider restart. Updates every 5 seconds.')}</p>
          <ol className={styles.history}>
            {[...data.history].reverse().map((event, index) => (
              <li key={`${data.history.length - index}-${event.at}-${event.detail}`}>
                <time dateTime={new Date(event.at).toISOString()}>{formatTime(event.at)}</time>
                <strong>{t(statusKeys[event.status] || event.status)}</strong>
                <span>{formatDetail(event.detail)}</span>
              </li>
            ))}
          </ol>
        </>
      )}
      {query.isError && (
        <Button
          mode='secondary'
          onClick={() => {
            void query.refetch()
          }}
        >
          {t('Refresh')}
        </Button>
      )}
    </section>
  )
}

/** Provider diagnostics and recovery are administrator tools: other users don't see the button at all */
export const DeviceDiagnosticsButton = observer(({ serial }: { serial: string }) => {
  const { t } = useTranslation()
  const { isAdmin } = useInjection(CONTAINER_IDS.currentUserProfileStore)
  const [shown, setShown] = useState(false)

  if (!isAdmin) {
    return null
  }

  return (
    <Popover
      aria-label={t('Device diagnostics')}
      content={shown ? <DiagnosticsPanel serial={serial} /> : null}
      role='dialog'
      shown={shown}
      trigger='click'
      onShownChange={setShown}
    >
      <Button aria-label={t('Device diagnostics')} mode='link' size='s' title={t('Device diagnostics')}>
        <Icon20InfoCircleOutline />
      </Button>
    </Popover>
  )
})
