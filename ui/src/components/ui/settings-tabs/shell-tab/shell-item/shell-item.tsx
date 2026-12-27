import { observer } from 'mobx-react-lite'
import { useInjection } from 'inversify-react'
import { useTranslation } from 'react-i18next'

import { ListItem } from '@/components/lib/list-item'
import { ConditionalRender } from '@/components/lib/conditional-render'

import { CONTAINER_IDS } from '@/config/inversify/container-ids'
import { joinLabeledValues } from '@/lib/utils/join-labeled-values.util'

import styles from './shell-item.module.css'

import type { ShellDevice } from '@/types/shell-device.type'

type ShellItemProps = {
  device: ShellDevice
}

export const ShellItem = observer(({ device }: ShellItemProps) => {
  const { t } = useTranslation()

  const shellSettingsService = useInjection(CONTAINER_IDS.shellSettingsService)

  const result = shellSettingsService.shellResults[device.serial]

  // The device's answer under its row, as terminal output; nothing until a command has run
  return (
    <div className={styles.shellItem}>
      <ListItem
        isOpenable={false}
        subtitle={`${t('Storage Id')}: ${device.storageId || t('No value')} · ${t('Place')}: ${device.place || t('No value')}`}
        title={`${device.manufacturer || t('Unknown')} ${device.model || t('Unknown')} (${device.marketName || t('Unknown')})`}
        extraSubtitle={joinLabeledValues([
          [t('Serial'), device.serial],
          [t('OS'), device.version],
          ['SDK', device.sdk],
          [t('Location'), device.provider?.name],
          [t('Group Origin'), device.group?.originName],
        ])}
      />
      <ConditionalRender conditions={[!!result]}>
        <pre className={styles.shellResult}>{result}</pre>
      </ConditionalRender>
    </div>
  )
})
