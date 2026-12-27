import cn from 'classnames'
import { observer } from 'mobx-react-lite'
import { useTranslation } from 'react-i18next'
import { View, Panel, CustomScrollView } from '@vkontakte/vkui'

import { DeviceTable } from '@/components/ui/device-table'
import { SearchDevice } from '@/components/ui/search-device'
import { DeviceStatistics } from '@/components/ui/device-statistics'
import { DeviceViewSwitch } from '@/components/ui/device-view-switch'
import { TableColumnVisibility } from '@/components/ui/table-column-visibility'
import { glassClassName } from '@/components/lib/glass-surface'

import { deviceTableState } from '@/store/device-table-state'

import styles from './devices-page.module.css'

export const DevicesPage = observer(() => {
  const { t } = useTranslation()

  return (
    <View activePanel='main'>
      <Panel className={styles.devicesPage} id='main'>
        <header className={styles.pageHeader}>
          <h1 className='dsLargeTitle'>{t('Devices')}</h1>
          <span className={styles.counter} id='devicesListCounter'>
            {deviceTableState.filteredDeviceCount}
          </span>
        </header>
        <DeviceStatistics />
        {/* The toolbar floats over the list as it scrolls: glass controls in the navigation layer */}
        <div className={cn(styles.toolbar, 'dsScrollEdge')}>
          <div className={cn(styles.search, glassClassName({ pill: true }))}>
            <SearchDevice />
          </div>
          <div className={styles.toolbarEnd}>
            <DeviceViewSwitch />
            <TableColumnVisibility />
          </div>
        </div>
        <CustomScrollView enableHorizontalScroll={deviceTableState.view === 'table'}>
          <DeviceTable />
        </CustomScrollView>
      </Panel>
    </View>
  )
})
