import cn from 'classnames'
import { useMemo } from 'react'
import { observer } from 'mobx-react-lite'
import { useInjection } from 'inversify-react'
import { useTranslation } from 'react-i18next'
import { Panel, View } from '@vkontakte/vkui'
import {
  Icon24GearOutline,
  Icon24KeyOutline,
  Icon24BriefcaseOutline,
  Icon24Users3Outline,
  Icon24SmartphoneOutline,
  Icon24UserOutline,
  Icon24ComputerOutline,
  Icon24StatisticsOutline,
  Icon24HistoryBackwardOutline,
} from '@vkontakte/icons'

import { TabsPanel } from '@/components/lib/tabs-panel'
import { GeneralTab } from '@/components/ui/settings-tabs/general-tab'
import { GroupsTab } from '@/components/ui/settings-tabs/groups-tab'
import { TeamsTab } from '@/components/ui/settings-tabs/teams-tab'
import { KeysTab } from '@/components/ui/settings-tabs/keys-tab'
import { DevicesTab } from '@/components/ui/settings-tabs/devices-tab'
import { ShellTab } from '@/components/ui/settings-tabs/shell-tab'
import { UsersTab } from '@/components/ui/settings-tabs/users-tab'
import { ActivityTab } from '@/components/ui/settings-tabs/activity-tab'
import { StatisticsTab } from '@/components/ui/settings-tabs/statistics-tab'

import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import {
  getSettingsDevicesRoute,
  getSettingsGroupsRoute,
  getSettingsTeamsRoute,
  getSettingsKeysRoute,
  getSettingsRoute,
  getSettingsShellRoute,
  getSettingsUsersRoute,
  getSettingsStatisticsRoute,
  getSettingsActivityRoute,
} from '@/constants/route-paths'

import styles from './settings-page.module.css'

import type { TabsContent } from '@/components/lib/tabs-panel'

export const SettingsPage = observer(() => {
  const { t } = useTranslation()

  const { isAdmin } = useInjection(CONTAINER_IDS.currentUserProfileStore)

  const tabsContent = useMemo<TabsContent[]>(
    () => [
      {
        id: getSettingsRoute(),
        title: t('General'),
        before: <Icon24GearOutline />,
        ariaControls: 'tab-content-general',
        content: <GeneralTab />,
      },
      {
        id: getSettingsKeysRoute(),
        title: t('Keys'),
        before: <Icon24KeyOutline />,
        ariaControls: 'tab-content-keys',
        content: <KeysTab />,
      },
      {
        id: getSettingsGroupsRoute(),
        title: t('Groups'),
        before: <Icon24BriefcaseOutline />,
        ariaControls: 'tab-content-groups',
        content: <GroupsTab />,
      },
      {
        id: getSettingsTeamsRoute(),
        title: t('Teams'),
        before: <Icon24Users3Outline />,
        ariaControls: 'tab-content-teams',
        disabled: !isAdmin,
        content: <TeamsTab />,
      },
      {
        id: getSettingsDevicesRoute(),
        title: t('Devices'),
        before: <Icon24SmartphoneOutline />,
        ariaControls: 'tab-content-devices',
        disabled: !isAdmin,
        content: <DevicesTab />,
      },
      {
        id: getSettingsUsersRoute(),
        title: t('Users'),
        before: <Icon24UserOutline />,
        ariaControls: 'tab-content-users',
        disabled: !isAdmin,
        content: <UsersTab />,
      },
      {
        id: getSettingsShellRoute(),
        title: t('Shell'),
        before: <Icon24ComputerOutline />,
        ariaControls: 'tab-content-shell',
        disabled: !isAdmin,
        content: <ShellTab />,
      },
      {
        id: getSettingsStatisticsRoute(),
        title: t('Statistics'),
        before: <Icon24StatisticsOutline />,
        ariaControls: 'tab-content-statistics',
        disabled: !isAdmin,
        content: <StatisticsTab />,
      },
      {
        id: getSettingsActivityRoute(),
        title: t('Activity'),
        before: <Icon24HistoryBackwardOutline />,
        ariaControls: 'tab-content-activity',
        disabled: !isAdmin,
        content: <ActivityTab />,
      },
    ],
    [t, isAdmin]
  )

  return (
    <View activePanel='settings'>
      <Panel className={styles.settingsPageWrapper} id='settings'>
        <h1 className={cn('dsLargeTitle', styles.title)}>{t('Settings')}</h1>
        <TabsPanel content={tabsContent} orientation='vertical' routeSync />
      </Panel>
    </View>
  )
})
