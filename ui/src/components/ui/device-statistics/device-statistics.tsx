import { useTranslation } from 'react-i18next'
import { observer } from 'mobx-react-lite'
import { useInjection } from 'inversify-react'

import { StatisticCard } from '@/components/lib/statistic-card'
import { StatisticCardIcon } from '@/components/lib/statistic-card/types'

import { deviceTableState } from '@/store/device-table-state'
import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import styles from './device-statistics.module.css'

import type { DeviceQuickFilter } from '@/lib/utils/matches-device-quick-filter.util'

/** The device counts, which double as quick filters of the list below: a second click shows all again */
export const DeviceStatistics = observer(() => {
  const { t } = useTranslation()

  const deviceListStore = useInjection(CONTAINER_IDS.deviceListStore)

  const toggle = (filter: DeviceQuickFilter) => () =>
    deviceTableState.setQuickFilter(deviceTableState.quickFilter === filter ? 'all' : filter)

  return (
    <div aria-label={t('Quick filters')} className={styles.grid} role='group'>
      <StatisticCard
        className={styles.deviceStatistics}
        color='var(--ds-color-accent)'
        icon={StatisticCardIcon.DEVICES_OUTLINE}
        selected={deviceTableState.quickFilter === 'all'}
        text={t('Total Devices')}
        value={deviceListStore.totalNumberDevices}
        onClick={() => deviceTableState.setQuickFilter('all')}
      />
      <StatisticCard
        appearance='accent-green'
        className={styles.deviceStatistics}
        icon={StatisticCardIcon.CHECK_CIRCLE_DEVICE_OUTLINE}
        selected={deviceTableState.quickFilter === 'available'}
        text={t('Usable Devices')}
        value={deviceListStore.usableDevicesCount}
        onClick={toggle('available')}
      />
      <StatisticCard
        className={styles.deviceStatistics}
        color='var(--ds-color-purple)'
        icon={StatisticCardIcon.USERS_OUTLINE}
        selected={deviceTableState.quickFilter === 'busy'}
        text={t('Busy Devices')}
        value={deviceListStore.busyDevicesCount}
        onClick={toggle('busy')}
      />
      <StatisticCard
        className={styles.deviceStatistics}
        color='var(--ds-color-warning)'
        icon={StatisticCardIcon.USER_CIRCLE_OUTLINE}
        selected={deviceTableState.quickFilter === 'mine'}
        text={t('My devices')}
        value={deviceListStore.usingDevicesCount}
        onClick={toggle('mine')}
      />
    </div>
  )
})
