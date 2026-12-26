import { memo } from 'react'
import { Link } from 'react-router'
import { useTranslation } from 'react-i18next'
import { useInjection } from 'inversify-react'
import { Button, Tooltip } from '@vkontakte/vkui'
import { Icon16WarningTriangle } from '@vkontakte/icons'

import { DeviceAdminLink } from '@/components/ui/device-admin-link'
import { DeviceDiagnosticsButton } from '@/components/ui/device-diagnostics/device-diagnostics'
import { ConditionalRender } from '@/components/lib/conditional-render'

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
        <Link to={getControlRoute(serial)}>
          <Button mode='outline' title={deviceState}>
            {t('Use')}
          </Button>
        </Link>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.ABSENT]}>
        <Button appearance='negative' mode='outline' title={deviceState} disabled>
          {t('Disconnected')}
        </Button>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.OFFLINE]}>
        <Button appearance='negative' mode='outline' title={deviceState} disabled>
          {t('Offline')}
        </Button>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.UNAUTHORIZED]}>
        <Button appearance='negative' mode='outline' title={deviceState} disabled>
          {t('Unauthorized')}
        </Button>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.PREPARING]}>
        <Button appearance='neutral' mode='outline' title={deviceState} disabled>
          {t('Preparing')}
        </Button>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.BUSY]}>
        <Button appearance='neutral' mode='outline' title={deviceState} disabled>
          {t('Busy')}
        </Button>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.AUTOMATED]}>
        <Link to={getWatchRoute(serial)}>
          <Button appearance='neutral' mode='outline' title={deviceState}>
            {t('Watch')}
          </Button>
        </Link>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.AUTOMATION]}>
        <Button appearance='positive' mode='outline' title={deviceState} onClick={onStopUsing}>
          {t('Stop Automation')}
        </Button>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.USING]}>
        <Button
          appearance='positive'
          id={`stopUsing_${serial}`}
          mode='primary'
          title={deviceState}
          onClick={onStopUsing}
        >
          {t('Stop Using')}
        </Button>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.PRESENT]}>
        <Button appearance='neutral' mode='outline' title={deviceState}>
          {t('Connected')}
        </Button>
      </ConditionalRender>
      <ConditionalRender conditions={[deviceState === DeviceState.UNHEALTHY]}>
        <Button appearance='negative' mode='outline' title={deviceState} disabled>
          {t('Unhealthy')}
        </Button>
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
