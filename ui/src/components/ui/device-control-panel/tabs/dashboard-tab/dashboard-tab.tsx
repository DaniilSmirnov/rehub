import { observer } from 'mobx-react-lite'
import { useInjection } from 'inversify-react'

import { ConditionalRender } from '@/components/lib/conditional-render'

import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import { ClipboardControl } from './clipboard-control'
import { AppUploadControl } from './app-upload-control'
import { RemoteDebugControl } from './remote-debug-control'
import { ShellControl } from './shell-control'
import { DeviceButtonsControl } from './device-buttons-control'
import { DeviceBookingControl } from './device-booking-control'
import { LinkOpenerControl } from './link-opener-control'

import styles from './dashboard-tab.module.css'

export const DashboardTab = observer(() => {
  const deviceBySerialStore = useInjection(CONTAINER_IDS.deviceBySerialStore)

  const { data: device } = deviceBySerialStore.deviceQueryResult()

  return (
    <div className={styles.dashboardTabContainer}>
      <div className={styles.dashboardTab}>
        {/* Two columns that each keep their own height, so one tall card leaves no hole beside it */}
        <div className={styles.column}>
          <DeviceButtonsControl className={styles.deviceButtons} />
          <AppUploadControl className={styles.appUpload} />
          <ClipboardControl className={styles.clipboard} />
        </div>
        <div className={styles.column}>
          {/* https://developer.apple.com/forums/thread/706761?answerId=714896022#714896022 */}
          {!deviceBySerialStore.session.silent && <DeviceBookingControl className={styles.deviceBooking} />}
          <RemoteDebugControl className={styles.remoteDebug} />
          <LinkOpenerControl className={styles.linkOpener} />
          <ConditionalRender conditions={[device?.platform == 'Android']}>
            <ShellControl className={styles.shell} />
          </ConditionalRender>
        </div>
      </div>
    </div>
  )
})
