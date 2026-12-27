import { memo } from 'react'
import { Link } from 'react-router'
import { useTranslation } from 'react-i18next'
import { useInjection } from 'inversify-react'
import { Button, Tooltip } from '@vkontakte/vkui'
import { Icon16WarningTriangle } from '@vkontakte/icons'

import { DeviceAdminLink } from '@/components/ui/device-admin-link'
import { DeviceDiagnosticsButton } from '@/components/ui/device-diagnostics/device-diagnostics'
import { ConditionalRender } from '@/components/lib/conditional-render'
import { StatusLabel } from '@/components/lib/status-label'

import { DeviceState } from '@/types/enums/device-state.enum'
import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import { getControlRoute, getWatchRoute } from '@/constants/route-paths'

import styles from '../device-table.module.css'

import type { ListDevice } from '@/types/list-device.type'

type DeviceStatusCellProps = {
  serial: ListDevice['serial']
  platform?: string
  deviceState: DeviceState
  quarantineReason?: string
}

export const DeviceStatusCell = memo(({ serial, deviceState, platform, quarantineReason }: DeviceStatusCellProps) => {
  const { t } = useTranslation()

  const deviceDisconnection = useInjection(CONTAINER_IDS.deviceDisconnection)

  const onStopUsing = () => {
    deviceDisconnection.stopUsingDevice(serial)
  }

  return (
    <span className={styles.statusCell}>
      <ConditionalRender conditions={[deviceState === DeviceState.AVAILABLE]}>
        <Link className={styles.statusAction} to={getControlRoute(serial)}>
          <Button mode='primary' title={deviceState}>
            {t('Use')}
          </Button>
        </Link>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.ABSENT]}>
        <StatusLabel tone='negative'>{t('Disconnected')}</StatusLabel>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.OFFLINE]}>
        <StatusLabel tone='negative'>{t('Offline')}</StatusLabel>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.UNAUTHORIZED]}>
        <StatusLabel tone='negative'>{t('Unauthorized')}</StatusLabel>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.PREPARING]}>
        <StatusLabel tone='neutral'>{t('Preparing')}</StatusLabel>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.BUSY]}>
        <StatusLabel tone='neutral'>{t('Busy')}</StatusLabel>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.AUTOMATED]}>
        <Link className={styles.statusAction} to={getWatchRoute(serial)}>
          <Button appearance='neutral' mode='outline' title={deviceState}>
            {t('Watch')}
          </Button>
        </Link>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.AUTOMATION]}>
        <Button
          appearance='positive'
          className={styles.statusAction}
          mode='outline'
          title={deviceState}
          onClick={onStopUsing}
        >
          {t('Stop Automation')}
        </Button>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.USING]}>
        <Button
          appearance='positive'
          className={styles.statusAction}
          id={`stopUsing_${serial}`}
          mode='primary'
          title={deviceState}
          onClick={onStopUsing}
        >
          {t('Stop Using')}
        </Button>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.PRESENT]}>
        <StatusLabel tone='positive'>{t('Connected')}</StatusLabel>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.UNHEALTHY]}>
        <StatusLabel tone='negative'>{t('Unhealthy')}</StatusLabel>
      </ConditionalRender>
      <ConditionalRender conditions={[!!quarantineReason]}>
        <Tooltip appearance='accent' description={`${t('Not picked for autotests (quarantine)')}: ${quarantineReason}`}>
          <Icon16WarningTriangle
            aria-label={t('Not picked for autotests (quarantine)')}
            color='var(--vkui--color_icon_negative)'
            style={{ display: 'inline-block', verticalAlign: 'middle' }}
          />
        </Tooltip>
      </ConditionalRender>
      {(platform === 'Android' || platform === 'iOS') && <DeviceDiagnosticsButton serial={serial} />}
      <DeviceAdminLink serial={serial} />
    </span>
  )
})
