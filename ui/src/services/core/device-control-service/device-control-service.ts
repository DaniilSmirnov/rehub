import { KEYBOARD_KEYS_MAP } from '@/constants/keyboard-keys-map'

import type {
  ApplicationAsset,
  ApplicationAssetsList,
  ApplicationKillResult,
  ApplicationLaunchResult,
  ApplicationsList,
} from '@/types/application.type'
import type { FSListMessage } from '@/types/fs-list-message.type'
import type { TransactionFactory } from '@/types/transaction-factory.type'
import type { DeviceBySerialStore } from '@/store/device-by-serial-store'
import type {
  DeviceEnvironmentRequest,
  ScreenRecordingResult,
  TouchDownArgs,
  TouchMoveArgs,
  TouchMoveIosArgs,
} from './types'
import type { InitializeTransactionReturn, InstallOptions } from '@/services/core/transaction-service/types'

export type DeviceRadio = 'wifi' | 'bluetooth'

export class DeviceControlService {
  finder = this.keyPress('finder')
  home = this.keyPress('home')
  menu = this.keyPress('menu')
  back = this.keyPress('back')
  appSwitch = this.keyPress('app_switch')
  switchCharset = this.keyPress('switch_charset')
  power = this.keyPress('power')
  camera = this.keyPress('camera')
  search = this.keyPress('search')
  mute = this.keyPress('mute')
  volumeDown = this.keyPress('volume_down')
  volumeUp = this.keyPress('volume_up')
  mediaRewind = this.keyPress('media_rewind')
  mediaPrevious = this.keyPress('media_previous')
  mediaPlayPause = this.keyPress('media_play_pause')
  mediaStop = this.keyPress('media_stop')
  mediaNext = this.keyPress('media_next')
  mediaFastForward = this.keyPress('media_fast_forward')

  constructor(
    protected deviceBySerialStore: DeviceBySerialStore,
    private transactionServiceFactory: TransactionFactory
  ) {}

  gestureStart(seq: number): void {
    this.sendOneWay('input.gestureStart', {
      seq,
    })
  }

  gestureStop(seq: number): void {
    this.sendOneWay('input.gestureStop', {
      seq,
    })
  }

  touchDown({ seq, contact, x, y, pressure }: TouchDownArgs): void {
    this.sendOneWay('input.touchDown', {
      seq,
      contact,
      x,
      y,
      pressure,
    })
  }

  tapDeviceTreeElement(label: string): void {
    this.sendOneWay('tapDeviceTreeElement', {
      label,
    })
  }

  async setAirplaneMode(state: boolean): Promise<InitializeTransactionReturn> {
    return await this.sendTwoWay('airplane.set', {
      enabled: state,
    })
  }

  async startScreenRecording(): Promise<InitializeTransactionReturn> {
    return await this.sendTwoWay('screen.record.start', {})
  }

  // Uploading a long recording takes a while: wait as long as the backend does
  async stopScreenRecording(): Promise<InitializeTransactionReturn<ScreenRecordingResult>> {
    return await this.sendTwoWay('screen.record.stop', undefined, 10 * 60 * 1000)
  }

  // NOTE: I have no idea where this method used
  touchMoveIos({ x, y, pX, pY, pressure, contact, seq }: TouchMoveIosArgs): void {
    this.sendOneWay('input.touchMoveIos', {
      seq,
      contact,
      toX: x,
      toY: y,
      fromX: pX,
      fromY: pY,
      pressure,
    })
  }

  touchMove({ seq, contact, x, y, pressure }: TouchMoveArgs): void {
    this.sendOneWay('input.touchMove', {
      seq,
      contact,
      x,
      y,
      pressure,
    })
  }

  touchUp(seq: number, contact: number): void {
    this.sendOneWay('input.touchUp', {
      seq,
      contact,
    })
  }

  touchCommit(seq: number): void {
    this.sendOneWay('input.touchCommit', {
      seq,
    })
  }

  touchReset(seq: number): void {
    this.sendOneWay('input.touchReset', {
      seq,
    })
  }

  type(text: string): void {
    this.sendOneWay('input.type', {
      text,
    })
  }

  paste(text: string): void {
    this.sendTwoWay('clipboard.paste', {
      text,
    })
  }

  copy(): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay('clipboard.copy')
  }

  keyDown(key: string): void {
    return this.keySender('input.keyDown', key)
  }

  keyUp(key: string): void {
    return this.keySender('input.keyUp', key)
  }

  changeQuality(quality: number): void {
    return this.sendOneWay('quality.change', {
      quality,
    })
  }

  rotate(rotation: number, lock?: boolean): void {
    return this.sendOneWay('display.rotate', {
      rotation,
      lock,
    })
  }

  unlockDevice(): void {
    return this.sendOneWay('device.unlockDevice')
  }

  getRadioStatus(radio: DeviceRadio): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay(`${radio}.get`)
  }

  setRadioEnabled(radio: DeviceRadio, enabled: boolean): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay(`${radio}.set`, { enabled })
  }

  fsRetrieve(file: string): Promise<InitializeTransactionReturn<{ href: string }>> {
    return this.sendTwoWay('fs.retrieve', {
      file,
    })
  }

  screenCapture(): Promise<InitializeTransactionReturn<{ href: string }>> {
    return this.sendTwoWay('screen.capture')
  }

  fsList(dir: string): Promise<InitializeTransactionReturn<FSListMessage[]>> {
    return this.sendTwoWay('fs.list', {
      dir,
    })
  }

  install(options: InstallOptions): Promise<InitializeTransactionReturn<ApplicationLaunchResult>> {
    return this.sendTwoWay('device.install', options)
  }

  uninstall(packageName: string): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay('device.uninstall', {
      packageName,
    })
  }

  getApps(): Promise<InitializeTransactionReturn<ApplicationsList>> {
    return this.sendTwoWay('device.getApps')
  }

  launchApp(pkg: string): Promise<InitializeTransactionReturn<ApplicationLaunchResult>> {
    return this.sendTwoWay('device.launchApp', { pkg })
  }

  terminateApp(): Promise<InitializeTransactionReturn<ApplicationKillResult>> {
    return this.sendTwoWay('app.kill')
  }

  killApp(): Promise<InitializeTransactionReturn<ApplicationKillResult>> {
    return this.sendTwoWay('app.kill', { force: true })
  }

  getAppAssetList(): Promise<InitializeTransactionReturn<ApplicationAssetsList>> {
    return this.sendTwoWay('app.getAssetList')
  }

  getAppAsset(url: string): Promise<InitializeTransactionReturn<ApplicationAsset>> {
    return this.sendTwoWay('app.getAsset', { url })
  }

  getAppHTML(): Promise<InitializeTransactionReturn<ApplicationAsset<false>>> {
    return this.sendTwoWay('app.getAppHTML')
  }

  getAppInspectServerUrl(): Promise<InitializeTransactionReturn<string>> {
    return this.sendTwoWay('app.getInspectServerUrl')
  }

  setEnvironment(request: DeviceEnvironmentRequest): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay('device.environment', request)
  }

  reboot(): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay('device.reboot')
  }

  startRemoteConnect(): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay('connect.start')
  }

  identify(): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay('device.identify')
  }

  getSdStatus(): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay('sd.status')
  }

  setLightTheme(): void {
    this.shell('cmd uimode night no')
  }

  setDarkTheme(): void {
    this.shell('cmd uimode night yes')
  }

  enableDKA(): void {
    this.shell('settings put global always_finish_activities 1')
  }

  disableDKA(): void {
    this.shell('settings put global always_finish_activities 0')
  }

  enableGoogleServices(): void {
    this.shell('pm enable com.google.android.gms')
    this.shell('pm enable-user com.google.android.gms')
  }

  disableGoogleServices(): void {
    this.shell('pm disable-user com.google.android.gms')
  }

  openLanguageChange(): void {
    this.shell('am start -a android.settings.LOCALE_SETTINGS')
  }

  fontChange(value: number): void {
    this.shell(`settings put system font_scale ${value}`)
  }

  openBrowser(url: string, browserId?: string): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay('browser.open', {
      url,
      browser: browserId || null,
    })
  }

  clearBrowser(browserId?: string): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay('browser.clear', {
      browser: browserId || null,
    })
  }

  startLogcat(filters: { tag: string; priority: number }): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay('logcat.start', {
      filters,
    })
  }

  stopLogcat(): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay('logcat.stop')
  }

  shell(command: string): Promise<InitializeTransactionReturn> {
    return this.sendTwoWay('shell.command', {
      command,
      timeout: 10000,
    })
  }

  private sendOneWay<T>(action: string, data?: T): void {
    const { data: device } = this.deviceBySerialStore.deviceQueryResult()

    const session = this.deviceBySerialStore.session

    if (session.silent && !session.ready) return
    session.socket.emit(action, device?.serial, data)
  }

  private async sendTwoWay<T, R>(
    action: string,
    data?: T,
    timeoutDelay?: number
  ): Promise<InitializeTransactionReturn<R>> {
    await this.deviceBySerialStore.session.waitUntilReady()
    const transaction = this.transactionServiceFactory<R>()
    const initializeTransaction = transaction.initializeTransaction(timeoutDelay)

    const device = await this.deviceBySerialStore.fetch()

    const platformSpecificAction = device?.manufacturer === 'Apple' ? `${action}Ios` : action

    this.deviceBySerialStore.session.socket.emit(
      platformSpecificAction,
      device?.serial,
      initializeTransaction.channel,
      data
    )

    return initializeTransaction
  }

  private keySender(type: string, key: string): void {
    if (KEYBOARD_KEYS_MAP[key]) {
      this.sendOneWay(type, {
        key: KEYBOARD_KEYS_MAP[key],
      })
    }
  }

  private keyPress(key: string): () => void {
    return () => {
      this.sendOneWay('input.keyPress', {
        key,
      })
    }
  }
}
