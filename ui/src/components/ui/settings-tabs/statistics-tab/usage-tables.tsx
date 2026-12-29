import { useState } from 'react'
import cn from 'classnames'
import { useTranslation } from 'react-i18next'
import { Button, Checkbox, Search } from '@vkontakte/vkui'
import { Icon20DownloadOutline } from '@vkontakte/icons'

import { formatDateWithLocale } from '@/lib/utils/format-date-with-locale.util'

import { downloadCsv } from './usage-csv'
import { toHours, useFormatDuration } from './format-duration'
import { SortableHeader } from './sortable-header'
import { useSortedRows } from './use-sorted-rows'
import { UtilizationBar } from './utilization-bar'

import styles from './statistics-tab.module.css'

import type { DeviceUsage, ModelUsage, UserUsage } from '@/generated/types'

const formatTime = (value: number) => formatDateWithLocale(new Date(value), 'PP p')
const average = (busyMs: number, sessions: number) => (sessions ? busyMs / sessions : 0)
const deviceName = (device: DeviceUsage) => device.marketName || device.model || device.serial

type DeviceSortKey =
  | 'name'
  | 'platform'
  | 'provider'
  | 'sessions'
  | 'busyMs'
  | 'average'
  | 'utilization'
  | 'users'
  | 'lastUsedAt'

const deviceSortValue = (device: DeviceUsage, key: DeviceSortKey) => {
  switch (key) {
    case 'name':
      return deviceName(device)
    case 'average':
      return average(device.busyMs, device.sessions)
    default:
      return device[key]
  }
}

export const DeviceUsageTable = ({ devices, fileName }: { devices: DeviceUsage[]; fileName: string }) => {
  const { t } = useTranslation()
  const formatDuration = useFormatDuration()
  const [search, setSearch] = useState('')
  const [onlyIdle, setOnlyIdle] = useState(false)
  const query = search.trim().toLowerCase()
  const filtered = devices.filter(
    (device) =>
      (!onlyIdle || device.sessions === 0) &&
      (!query ||
        [device.serial, device.model, device.marketName, device.manufacturer, device.provider].some((value) =>
          value?.toLowerCase().includes(query)
        ))
  )
  const { sorted, sort, toggleSort } = useSortedRows<DeviceUsage, DeviceSortKey>(filtered, deviceSortValue, {
    key: 'busyMs',
    direction: 'desc',
  })
  const header = (key: DeviceSortKey, title: string, numeric = false) => (
    <SortableHeader numeric={numeric} sort={sort} sortKey={key} onSort={toggleSort}>
      {title}
    </SortableHeader>
  )

  const onExport = () =>
    downloadCsv(fileName, [
      [
        t('Device'),
        t('Serial'),
        t('Manufacturer'),
        t('Platform'),
        t('Provider'),
        t('Sessions'),
        `${t('Time in use')}, ${t('hours')}`,
        `${t('Average session')}, ${t('hours')}`,
        `${t('Utilization')}, %`,
        t('Users'),
        t('Last used'),
      ],
      ...sorted.map((device) => [
        deviceName(device),
        device.serial,
        device.manufacturer,
        device.platform,
        device.provider,
        device.sessions,
        toHours(device.busyMs),
        toHours(average(device.busyMs, device.sessions)),
        Math.round(device.utilization * 1000) / 10,
        device.users,
        device.lastUsedAt ? new Date(device.lastUsedAt).toISOString() : undefined,
      ]),
    ])

  return (
    <>
      <div className={styles.toolbar}>
        <Search
          className={styles.search}
          clearLabel={t('Clear')}
          placeholder={t('Search')}
          value={search}
          noPadding
          onChange={(event) => setSearch(event.target.value)}
        />
        <Checkbox checked={onlyIdle} onChange={(event) => setOnlyIdle(event.target.checked)}>
          {t('Only idle devices')}
        </Checkbox>
        <Button before={<Icon20DownloadOutline />} mode='tertiary' size='s' onClick={onExport}>
          {t('Export CSV')}
        </Button>
      </div>
      <div className={styles.tableWrapper}>
        <table className={styles.table}>
          <thead>
            <tr>
              {header('name', t('Device'))}
              {header('platform', t('Platform'))}
              {header('provider', t('Provider'))}
              {header('sessions', t('Sessions'), true)}
              {header('busyMs', t('Time in use'), true)}
              {header('average', t('Average session'), true)}
              {header('utilization', t('Utilization'))}
              {header('users', t('Users'), true)}
              {header('lastUsedAt', t('Last used'))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((device) => (
              <tr key={device.serial} className={cn({ [styles.idle]: device.sessions === 0 })}>
                <td>
                  {deviceName(device)}
                  <div className={styles.secondary}>{device.serial}</div>
                </td>
                <td>{device.platform ?? '—'}</td>
                <td className={cn(styles.secondary, styles.nowrap)}>{device.provider ?? '—'}</td>
                <td className={styles.numeric}>{device.sessions}</td>
                <td className={cn(styles.numeric, styles.nowrap)}>{formatDuration(device.busyMs)}</td>
                <td className={cn(styles.numeric, styles.nowrap)}>
                  {device.sessions ? formatDuration(average(device.busyMs, device.sessions)) : '—'}
                </td>
                <td>
                  <UtilizationBar value={device.utilization} />
                </td>
                <td className={styles.numeric}>{device.users}</td>
                <td className={styles.nowrap}>{device.lastUsedAt ? formatTime(device.lastUsedAt) : t('Not used')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!sorted.length && <div className={styles.empty}>{t('No devices found')}</div>}
      </div>
    </>
  )
}

type UserSortKey = 'email' | 'sessions' | 'busyMs' | 'average' | 'devices'

const userSortValue = (user: UserUsage, key: UserSortKey) =>
  key === 'average' ? average(user.busyMs, user.sessions) : user[key]

export const UserUsageTable = ({ users, fileName }: { users: UserUsage[]; fileName: string }) => {
  const { t } = useTranslation()
  const formatDuration = useFormatDuration()
  const { sorted, sort, toggleSort } = useSortedRows<UserUsage, UserSortKey>(users, userSortValue, {
    key: 'busyMs',
    direction: 'desc',
  })
  const header = (key: UserSortKey, title: string, numeric = false) => (
    <SortableHeader numeric={numeric} sort={sort} sortKey={key} onSort={toggleSort}>
      {title}
    </SortableHeader>
  )

  const onExport = () =>
    downloadCsv(fileName, [
      [
        t('User'),
        t('Sessions'),
        `${t('Time in use')}, ${t('hours')}`,
        `${t('Average session')}, ${t('hours')}`,
        t('Devices'),
      ],
      ...sorted.map((user) => [
        user.email,
        user.sessions,
        toHours(user.busyMs),
        toHours(average(user.busyMs, user.sessions)),
        user.devices,
      ]),
    ])

  return (
    <>
      <div className={styles.toolbar}>
        <Button before={<Icon20DownloadOutline />} disabled={!users.length} mode='tertiary' size='s' onClick={onExport}>
          {t('Export CSV')}
        </Button>
      </div>
      <div className={styles.tableWrapper}>
        <table className={styles.table}>
          <thead>
            <tr>
              {header('email', t('User'))}
              {header('sessions', t('Sessions'), true)}
              {header('busyMs', t('Time in use'), true)}
              {header('average', t('Average session'), true)}
              {header('devices', t('Devices'), true)}
            </tr>
          </thead>
          <tbody>
            {sorted.map((user) => (
              <tr key={user.email}>
                <td>{user.email}</td>
                <td className={styles.numeric}>{user.sessions}</td>
                <td className={cn(styles.numeric, styles.nowrap)}>{formatDuration(user.busyMs)}</td>
                <td className={cn(styles.numeric, styles.nowrap)}>
                  {formatDuration(average(user.busyMs, user.sessions))}
                </td>
                <td className={styles.numeric}>{user.devices}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!sorted.length && <div className={styles.empty}>{t('Nobody used devices in this period')}</div>}
      </div>
    </>
  )
}

type ModelSortKey = 'model' | 'devices' | 'sessions' | 'busyMs' | 'utilization'

const modelSortValue = (model: ModelUsage, key: ModelSortKey) => model[key]

export const ModelUsageTable = ({ models }: { models: ModelUsage[] }) => {
  const { t } = useTranslation()
  const formatDuration = useFormatDuration()
  const { sorted, sort, toggleSort } = useSortedRows<ModelUsage, ModelSortKey>(models, modelSortValue, {
    key: 'busyMs',
    direction: 'desc',
  })
  const header = (key: ModelSortKey, title: string, numeric = false) => (
    <SortableHeader numeric={numeric} sort={sort} sortKey={key} onSort={toggleSort}>
      {title}
    </SortableHeader>
  )

  return (
    <div className={styles.tableWrapper}>
      <table className={styles.table}>
        <thead>
          <tr>
            {header('model', t('Model'))}
            {header('devices', t('Devices'), true)}
            {header('sessions', t('Sessions'), true)}
            {header('busyMs', t('Time in use'), true)}
            {header('utilization', t('Utilization'))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((model) => (
            <tr key={model.model}>
              <td>{model.model === 'Unknown' ? t('Unknown') : model.model}</td>
              <td className={styles.numeric}>{model.devices}</td>
              <td className={styles.numeric}>{model.sessions}</td>
              <td className={cn(styles.numeric, styles.nowrap)}>{formatDuration(model.busyMs)}</td>
              <td>
                <UtilizationBar value={model.utilization} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
