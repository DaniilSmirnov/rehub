import cn from 'classnames'
import { observer } from 'mobx-react-lite'
import { useTranslation } from 'react-i18next'
import { Icon24ListBulletOutline, Icon24Square4Outline } from '@vkontakte/icons'

import { glassClassName } from '@/components/lib/glass-surface'

import { deviceTableState } from '@/store/device-table-state'

import styles from './device-view-switch.module.css'

import type { DeviceListView } from '@/store/device-table-state'

const VIEWS: { view: DeviceListView; label: string; icon: JSX.Element }[] = [
  { view: 'table', label: 'Table', icon: <Icon24ListBulletOutline /> },
  { view: 'cards', label: 'Cards', icon: <Icon24Square4Outline /> },
]

/** Switches the device list between the table and the cards: a segmented control of glass in the toolbar */
export const DeviceViewSwitch = observer(() => {
  const { t } = useTranslation()

  return (
    <div aria-label={t('View')} className={cn(styles.switch, glassClassName({ pill: true }))} role='radiogroup'>
      {VIEWS.map(({ view, label, icon }) => (
        <button
          key={view}
          aria-checked={deviceTableState.view === view}
          aria-label={t(label)}
          className={cn(styles.segment, { dsGlassSelection: deviceTableState.view === view })}
          role='radio'
          title={t(label)}
          type='button'
          onClick={() => deviceTableState.setView(view)}
        >
          {icon}
        </button>
      ))}
    </div>
  )
})
