import type { DeviceSession } from '@/services/device-session'
import type { interfaces } from 'inversify'
import type { InfoService } from '@/services/info-service'
import type { GroupService } from '@/services/group-service'
import type { LogcatService } from '@/services/logcat-service'
import type { AdbKeyService } from '@/services/adb-key-service'
import type { DeviceListStore } from '@/store/device-list-store'
import type { LinkOpenerStore } from '@/store/link-opener-store'
import type { BookingService } from '@/services/booking-service'
import type { DeviceConnection } from '@/store/device-connection'
import type { ShellControlStore } from '@/store/shell-control-store'
import type { DeviceControlStore } from '@/store/device-control-store'
import type { DeviceDisconnection } from '@/store/device-disconnection'
import type { MobxQueryFactory } from '@/types/mobx-query-factory.type'
import type { DeviceBySerialStore } from '@/store/device-by-serial-store'
import type { AccessTokenService } from '@/services/access-token-service'
import type { TouchService } from '@/services/touch-service/touch-service'
import type { TransactionFactory } from '@/types/transaction-factory.type'
import type { FileExplorerService } from '@/services/file-explorer-service'
import type { ShellSettingsService } from '@/services/shell-settings-service'
import type { UserSettingsService } from '@/services/user-settings-service'
import type { GroupSettingsService } from '@/services/group-settings-service'
import type { MobxMutationFactory } from '@/types/mobx-mutation-factory.type'
import type { DeviceSettingsService } from '@/services/device-settings-service'
import type { ScalingService } from '@/services/scaling-service/scaling-service'
import type { DeviceLifecycleService } from '@/services/device-lifecycle-service'
import type { CurrentUserProfileStore } from '@/store/current-user-profile-store'
import type { SettingsService } from '@/services/settings-service/settings-service'
import type { KeyboardService } from '@/services/keyboard-service/keyboard-service'
import type { SaveLogsService } from '@/services/save-logs-service/save-logs-service'
import type { GroupItemService } from '@/services/group-item-service/group-item-service'
import type { DeviceScreenStore } from '@/store/device-screen-store/device-screen-store'
import type { LogsTrackerService } from '@/services/logs-tracker-service/logs-tracker-service'
import type { ApplicationInstallationService } from '@/services/application-installation/application-installation-service'
import type { TeamSettingsService } from '@/services/team-settings-service'
import type { TeamItemService } from '@/services/team-item-service'

export const CONTAINER_IDS: {
  deviceSession: interfaces.ServiceIdentifier<DeviceSession>
  groupId: interfaces.ServiceIdentifier<string>
  teamId: interfaces.ServiceIdentifier<string>
  deviceSerial: interfaces.ServiceIdentifier<string>
  infoService: interfaces.ServiceIdentifier<InfoService>
  touchService: interfaces.ServiceIdentifier<TouchService>
  groupService: interfaces.ServiceIdentifier<GroupService>
  logcatService: interfaces.ServiceIdentifier<LogcatService>
  adbKeyService: interfaces.ServiceIdentifier<AdbKeyService>
  bookingService: interfaces.ServiceIdentifier<BookingService>
  scalingService: interfaces.ServiceIdentifier<ScalingService>
  linkOpenerStore: interfaces.ServiceIdentifier<LinkOpenerStore>
  keyboardService: interfaces.ServiceIdentifier<KeyboardService>
  deviceListStore: interfaces.ServiceIdentifier<DeviceListStore>
  settingsService: interfaces.ServiceIdentifier<SettingsService>
  saveLogsService: interfaces.ServiceIdentifier<SaveLogsService>
  groupItemService: interfaces.ServiceIdentifier<GroupItemService>
  teamItemService: interfaces.ServiceIdentifier<TeamItemService>
  deviceConnection: interfaces.ServiceIdentifier<DeviceConnection>
  factoryMobxQuery: interfaces.ServiceIdentifier<MobxQueryFactory>
  shellControlStore: interfaces.ServiceIdentifier<ShellControlStore>
  deviceScreenStore: interfaces.ServiceIdentifier<DeviceScreenStore>
  accessTokenService: interfaces.ServiceIdentifier<AccessTokenService>
  deviceControlStore: interfaces.ServiceIdentifier<DeviceControlStore>
  logsTrackerService: interfaces.ServiceIdentifier<LogsTrackerService>
  deviceBySerialStore: interfaces.ServiceIdentifier<DeviceBySerialStore>
  deviceDisconnection: interfaces.ServiceIdentifier<DeviceDisconnection>
  userSettingsService: interfaces.ServiceIdentifier<UserSettingsService>
  fileExplorerService: interfaces.ServiceIdentifier<FileExplorerService>
  factoryMobxMutation: interfaces.ServiceIdentifier<MobxMutationFactory>
  shellSettingsService: interfaces.ServiceIdentifier<ShellSettingsService>
  groupSettingsService: interfaces.ServiceIdentifier<GroupSettingsService>
  teamSettingsService: interfaces.ServiceIdentifier<TeamSettingsService>
  deviceSettingsService: interfaces.ServiceIdentifier<DeviceSettingsService>
  deviceLifecycleService: interfaces.ServiceIdentifier<DeviceLifecycleService>
  factoryTransactionService: interfaces.ServiceIdentifier<TransactionFactory>
  currentUserProfileStore: interfaces.ServiceIdentifier<CurrentUserProfileStore>
  applicationInstallationService: interfaces.ServiceIdentifier<ApplicationInstallationService>
} = {
  deviceSession: Symbol.for('DeviceSession'),
  groupId: Symbol.for('groupId'),
  teamId: Symbol.for('teamId'),
  deviceSerial: Symbol.for('serial'),
  infoService: Symbol.for('InfoService'),
  touchService: Symbol.for('TouchService'),
  groupService: Symbol.for('GroupService'),
  logcatService: Symbol.for('LogcatService'),
  adbKeyService: Symbol.for('AdbKeyService'),
  bookingService: Symbol.for('BookingService'),
  scalingService: Symbol.for('ScalingService'),
  linkOpenerStore: Symbol.for('LinkOpenerStore'),
  keyboardService: Symbol.for('KeyboardService'),
  deviceListStore: Symbol.for('DeviceListStore'),
  settingsService: Symbol.for('SettingsService'),
  saveLogsService: Symbol.for('SaveLogsService'),
  groupItemService: Symbol.for('GroupItemService'),
  teamItemService: Symbol.for('TeamItemService'),
  deviceConnection: Symbol.for('DeviceConnection'),
  factoryMobxQuery: Symbol.for('Factory<MobxQuery>'),
  shellControlStore: Symbol.for('ShellControlStore'),
  deviceScreenStore: Symbol.for('DeviceScreenStore'),
  accessTokenService: Symbol.for('AccessTokenService'),
  deviceControlStore: Symbol.for('DeviceControlStore'),
  logsTrackerService: Symbol.for('LogsTrackerService'),
  deviceBySerialStore: Symbol.for('DeviceBySerialStore'),
  deviceDisconnection: Symbol.for('DeviceDisconnection'),
  userSettingsService: Symbol.for('UserSettingsService'),
  fileExplorerService: Symbol.for('FileExplorerService'),
  factoryMobxMutation: Symbol.for('Factory<MobxMutation>'),
  shellSettingsService: Symbol.for('ShellSettingsService'),
  groupSettingsService: Symbol.for('GroupSettingsService'),
  teamSettingsService: Symbol.for('TeamSettingsService'),
  deviceSettingsService: Symbol.for('DeviceSettingsService'),
  deviceLifecycleService: Symbol.for('DeviceLifecycleService'),
  factoryTransactionService: Symbol.for('Factory<TransactionService>'),
  currentUserProfileStore: Symbol.for('CurrentUserProfileStore'),
  applicationInstallationService: Symbol.for('ApplicationInstallationService'),
}
