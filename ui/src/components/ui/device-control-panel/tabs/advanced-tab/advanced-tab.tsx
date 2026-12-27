import { useInjection } from 'inversify-react'
import { observer } from 'mobx-react-lite'

import { ConditionalRender } from '@/components/lib/conditional-render'

import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import { MaintenanceControl } from './maintenance-control'
import { EnvironmentControl } from './environment-control'

import styles from './advanced-tab.module.css'

export const AdvancedTab = observer(() => {
  const deviceBySerialStore = useInjection(CONTAINER_IDS.deviceBySerialStore)
  const { data: device } = deviceBySerialStore.deviceQueryResult()

  return (
    <div className={styles.advancedTab}>
      <MaintenanceControl />
      <ConditionalRender conditions={[device?.platform === 'Android']}>
        <EnvironmentControl />
      </ConditionalRender>
    </div>
  )
})
