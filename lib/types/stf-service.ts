// Generated from vendor/STFService/wire.proto by scripts/generate-service-types.mts.
// protobuf.js v5 supplies the runtime constructors; this file describes their wire contract.
export interface LegacyByteBuffer {toBuffer(): Buffer}
export type LegacyBinary = Uint8Array | LegacyByteBuffer
export interface LegacyMessage {encodeNB(): Buffer}
export type MessageType = 1 | 2 | 3 | 4 | 24 | 20 | 32 | 26 | 5 | 99 | 6 | 19 | 7 | 27 | 25 | 8 | 23 | 29 | 31 | 9 | 10 | 21 | 12 | 11 | 22 | 30 | 28 | 13 | 14 | 15 | 16 | 17 | 18
export type ClipboardType = 1
export type RingerMode = 0 | 1 | 2
export type KeyEvent = 0 | 1 | 2
export interface Envelope {
    id?: number | null
    type: MessageType
    message: LegacyBinary
}
export interface AirplaneModeEvent {
    enabled: boolean
}
export interface BatteryEvent {
    status: string
    health: string
    source: string
    level: number
    scale: number
    temp: number
    voltage: number
}
export interface GetServicesAvailabilityRequest {

}
export interface GetServicesAvailabilityResponse {
    success: boolean
    hasGMS: boolean
    hasHMS: boolean
}
export interface BrowserApp {
    name: string
    component: string
    selected: boolean
    system: boolean
}
export interface BrowserPackageEvent {
    selected: boolean
    apps: BrowserApp[]
}
export interface ConnectivityEvent {
    connected: boolean
    type?: string | null
    subtype?: string | null
    failover?: boolean | null
    roaming?: boolean | null
}
export interface PhoneStateEvent {
    state: string
    manual: boolean
    operator?: string | null
}
export interface RotationEvent {
    rotation: number
}
export interface GetVersionRequest {

}
export interface GetVersionResponse {
    success: boolean
    version?: string | null
}
export interface SetKeyguardStateRequest {
    enabled: boolean
}
export interface SetKeyguardStateResponse {
    success: boolean
}
export interface SetWakeLockRequest {
    enabled: boolean
}
export interface SetWakeLockResponse {
    success: boolean
}
export interface SetClipboardRequest {
    type: ClipboardType
    text?: string | null
}
export interface SetClipboardResponse {
    success: boolean
}
export interface GetClipboardRequest {
    type: ClipboardType
}
export interface GetClipboardResponse {
    success: boolean
    type?: ClipboardType | null
    text?: string | null
}
export interface GetBrowsersRequest {

}
export interface GetBrowsersResponse {
    success: boolean
    selected: boolean
    apps: BrowserApp[]
}
export interface GetDisplayRequest {
    id: number
}
export interface GetDisplayResponse {
    success: boolean
    width?: number | null
    height?: number | null
    xdpi?: number | null
    ydpi?: number | null
    fps?: number | null
    density?: number | null
    rotation?: number | null
    secure?: boolean | null
}
export interface Property {
    name: string
    value: string
}
export interface GetPropertiesRequest {
    properties: string[]
}
export interface GetPropertiesResponse {
    success: boolean
    properties: Property[]
}
export interface DoIdentifyRequest {
    serial: string
}
export interface DoIdentifyResponse {
    success: boolean
}
export interface GetAccountsRequest {
    type?: string | null
}
export interface GetAccountsResponse {
    success: boolean
    accounts: string[]
}
export interface DoAddAccountMenuRequest {

}
export interface DoAddAccountMenuResponse {
    success: boolean
}
export interface DoRemoveAccountRequest {
    type: string
    account?: string | null
}
export interface DoRemoveAccountResponse {
    success: boolean
}
export interface SetRingerModeRequest {
    mode: RingerMode
}
export interface SetRingerModeResponse {
    success: boolean
}
export interface GetRingerModeRequest {

}
export interface GetRingerModeResponse {
    success: boolean
    mode: RingerMode
}
export interface SetWifiEnabledRequest {
    enabled: boolean
}
export interface SetWifiEnabledResponse {
    success: boolean
}
export interface GetWifiStatusRequest {

}
export interface GetWifiStatusResponse {
    success: boolean
    status: boolean
}
export interface GetRootStatusRequest {

}
export interface GetRootStatusResponse {
    success: boolean
    status: boolean
}
export interface SetBluetoothEnabledRequest {
    enabled: boolean
}
export interface SetBluetoothEnabledResponse {
    success: boolean
}
export interface GetBluetoothStatusRequest {

}
export interface GetBluetoothStatusResponse {
    success: boolean
    status: boolean
}
export interface DoCleanBluetoothBondedDevicesRequest {

}
export interface DoCleanBluetoothBondedDevicesResponse {
    success: boolean
}
export interface GetSdStatusRequest {

}
export interface GetSdStatusResponse {
    success: boolean
    mounted: boolean
}
export interface SetMasterMuteRequest {
    enabled: boolean
}
export interface SetMasterMuteResponse {
    success: boolean
}
export interface KeyEventRequest {
    event: KeyEvent
    keyCode: number
    shiftKey?: boolean | null
    ctrlKey?: boolean | null
    altKey?: boolean | null
    metaKey?: boolean | null
    symKey?: boolean | null
    functionKey?: boolean | null
    capsLockKey?: boolean | null
    scrollLockKey?: boolean | null
    numLockKey?: boolean | null
}
export interface DoTypeRequest {
    text: string
}
export interface SetRotationRequest {
    rotation: number
    lock: boolean
}
export interface DoWakeRequest {

}
export interface ServiceProtocol {
    MessageType: {readonly DO_IDENTIFY: 1; readonly DO_KEYEVENT: 2; readonly DO_TYPE: 3; readonly DO_WAKE: 4; readonly DO_ADD_ACCOUNT_MENU: 24; readonly DO_REMOVE_ACCOUNT: 20; readonly DO_CLEAN_BLUETOOTH_BONDED_DEVICES: 32; readonly GET_ACCOUNTS: 26; readonly GET_BROWSERS: 5; readonly GET_SERVICES: 99; readonly GET_CLIPBOARD: 6; readonly GET_DISPLAY: 19; readonly GET_PROPERTIES: 7; readonly GET_RINGER_MODE: 27; readonly GET_SD_STATUS: 25; readonly GET_VERSION: 8; readonly GET_WIFI_STATUS: 23; readonly GET_BLUETOOTH_STATUS: 29; readonly GET_ROOT_STATUS: 31; readonly SET_CLIPBOARD: 9; readonly SET_KEYGUARD_STATE: 10; readonly SET_RINGER_MODE: 21; readonly SET_ROTATION: 12; readonly SET_WAKE_LOCK: 11; readonly SET_WIFI_ENABLED: 22; readonly SET_BLUETOOTH_ENABLED: 30; readonly SET_MASTER_MUTE: 28; readonly EVENT_AIRPLANE_MODE: 13; readonly EVENT_BATTERY: 14; readonly EVENT_CONNECTIVITY: 15; readonly EVENT_PHONE_STATE: 16; readonly EVENT_ROTATION: 17; readonly EVENT_BROWSER_PACKAGE: 18}
    ClipboardType: {readonly TEXT: 1}
    RingerMode: {readonly SILENT: 0; readonly VIBRATE: 1; readonly NORMAL: 2}
    KeyEvent: {readonly DOWN: 0; readonly UP: 1; readonly PRESS: 2}
    Envelope: {
        new(fields?: Partial<Envelope>): Envelope & LegacyMessage
        new(id?: number | null, type?: MessageType | null, message?: LegacyBinary | null): Envelope & LegacyMessage
        decode(value: LegacyBinary): Envelope & LegacyMessage
    }
    AirplaneModeEvent: {
        new(fields?: Partial<AirplaneModeEvent>): AirplaneModeEvent & LegacyMessage
        new(enabled?: boolean | null): AirplaneModeEvent & LegacyMessage
        decode(value: LegacyBinary): AirplaneModeEvent & LegacyMessage
    }
    BatteryEvent: {
        new(fields?: Partial<BatteryEvent>): BatteryEvent & LegacyMessage
        new(status?: string | null, health?: string | null, source?: string | null, level?: number | null, scale?: number | null, temp?: number | null, voltage?: number | null): BatteryEvent & LegacyMessage
        decode(value: LegacyBinary): BatteryEvent & LegacyMessage
    }
    GetServicesAvailabilityRequest: {
        new(fields?: Partial<GetServicesAvailabilityRequest>): GetServicesAvailabilityRequest & LegacyMessage
        new(): GetServicesAvailabilityRequest & LegacyMessage
        decode(value: LegacyBinary): GetServicesAvailabilityRequest & LegacyMessage
    }
    GetServicesAvailabilityResponse: {
        new(fields?: Partial<GetServicesAvailabilityResponse>): GetServicesAvailabilityResponse & LegacyMessage
        new(success?: boolean | null, hasGMS?: boolean | null, hasHMS?: boolean | null): GetServicesAvailabilityResponse & LegacyMessage
        decode(value: LegacyBinary): GetServicesAvailabilityResponse & LegacyMessage
    }
    BrowserApp: {
        new(fields?: Partial<BrowserApp>): BrowserApp & LegacyMessage
        new(name?: string | null, component?: string | null, selected?: boolean | null, system?: boolean | null): BrowserApp & LegacyMessage
        decode(value: LegacyBinary): BrowserApp & LegacyMessage
    }
    BrowserPackageEvent: {
        new(fields?: Partial<BrowserPackageEvent>): BrowserPackageEvent & LegacyMessage
        new(selected?: boolean | null, apps?: BrowserApp[] | null): BrowserPackageEvent & LegacyMessage
        decode(value: LegacyBinary): BrowserPackageEvent & LegacyMessage
    }
    ConnectivityEvent: {
        new(fields?: Partial<ConnectivityEvent>): ConnectivityEvent & LegacyMessage
        new(connected?: boolean | null, type?: string | null, subtype?: string | null, failover?: boolean | null, roaming?: boolean | null): ConnectivityEvent & LegacyMessage
        decode(value: LegacyBinary): ConnectivityEvent & LegacyMessage
    }
    PhoneStateEvent: {
        new(fields?: Partial<PhoneStateEvent>): PhoneStateEvent & LegacyMessage
        new(state?: string | null, manual?: boolean | null, operator?: string | null): PhoneStateEvent & LegacyMessage
        decode(value: LegacyBinary): PhoneStateEvent & LegacyMessage
    }
    RotationEvent: {
        new(fields?: Partial<RotationEvent>): RotationEvent & LegacyMessage
        new(rotation?: number | null): RotationEvent & LegacyMessage
        decode(value: LegacyBinary): RotationEvent & LegacyMessage
    }
    GetVersionRequest: {
        new(fields?: Partial<GetVersionRequest>): GetVersionRequest & LegacyMessage
        new(): GetVersionRequest & LegacyMessage
        decode(value: LegacyBinary): GetVersionRequest & LegacyMessage
    }
    GetVersionResponse: {
        new(fields?: Partial<GetVersionResponse>): GetVersionResponse & LegacyMessage
        new(success?: boolean | null, version?: string | null): GetVersionResponse & LegacyMessage
        decode(value: LegacyBinary): GetVersionResponse & LegacyMessage
    }
    SetKeyguardStateRequest: {
        new(fields?: Partial<SetKeyguardStateRequest>): SetKeyguardStateRequest & LegacyMessage
        new(enabled?: boolean | null): SetKeyguardStateRequest & LegacyMessage
        decode(value: LegacyBinary): SetKeyguardStateRequest & LegacyMessage
    }
    SetKeyguardStateResponse: {
        new(fields?: Partial<SetKeyguardStateResponse>): SetKeyguardStateResponse & LegacyMessage
        new(success?: boolean | null): SetKeyguardStateResponse & LegacyMessage
        decode(value: LegacyBinary): SetKeyguardStateResponse & LegacyMessage
    }
    SetWakeLockRequest: {
        new(fields?: Partial<SetWakeLockRequest>): SetWakeLockRequest & LegacyMessage
        new(enabled?: boolean | null): SetWakeLockRequest & LegacyMessage
        decode(value: LegacyBinary): SetWakeLockRequest & LegacyMessage
    }
    SetWakeLockResponse: {
        new(fields?: Partial<SetWakeLockResponse>): SetWakeLockResponse & LegacyMessage
        new(success?: boolean | null): SetWakeLockResponse & LegacyMessage
        decode(value: LegacyBinary): SetWakeLockResponse & LegacyMessage
    }
    SetClipboardRequest: {
        new(fields?: Partial<SetClipboardRequest>): SetClipboardRequest & LegacyMessage
        new(type?: ClipboardType | null, text?: string | null): SetClipboardRequest & LegacyMessage
        decode(value: LegacyBinary): SetClipboardRequest & LegacyMessage
    }
    SetClipboardResponse: {
        new(fields?: Partial<SetClipboardResponse>): SetClipboardResponse & LegacyMessage
        new(success?: boolean | null): SetClipboardResponse & LegacyMessage
        decode(value: LegacyBinary): SetClipboardResponse & LegacyMessage
    }
    GetClipboardRequest: {
        new(fields?: Partial<GetClipboardRequest>): GetClipboardRequest & LegacyMessage
        new(type?: ClipboardType | null): GetClipboardRequest & LegacyMessage
        decode(value: LegacyBinary): GetClipboardRequest & LegacyMessage
    }
    GetClipboardResponse: {
        new(fields?: Partial<GetClipboardResponse>): GetClipboardResponse & LegacyMessage
        new(success?: boolean | null, type?: ClipboardType | null, text?: string | null): GetClipboardResponse & LegacyMessage
        decode(value: LegacyBinary): GetClipboardResponse & LegacyMessage
    }
    GetBrowsersRequest: {
        new(fields?: Partial<GetBrowsersRequest>): GetBrowsersRequest & LegacyMessage
        new(): GetBrowsersRequest & LegacyMessage
        decode(value: LegacyBinary): GetBrowsersRequest & LegacyMessage
    }
    GetBrowsersResponse: {
        new(fields?: Partial<GetBrowsersResponse>): GetBrowsersResponse & LegacyMessage
        new(success?: boolean | null, selected?: boolean | null, apps?: BrowserApp[] | null): GetBrowsersResponse & LegacyMessage
        decode(value: LegacyBinary): GetBrowsersResponse & LegacyMessage
    }
    GetDisplayRequest: {
        new(fields?: Partial<GetDisplayRequest>): GetDisplayRequest & LegacyMessage
        new(id?: number | null): GetDisplayRequest & LegacyMessage
        decode(value: LegacyBinary): GetDisplayRequest & LegacyMessage
    }
    GetDisplayResponse: {
        new(fields?: Partial<GetDisplayResponse>): GetDisplayResponse & LegacyMessage
        new(success?: boolean | null, width?: number | null, height?: number | null, xdpi?: number | null, ydpi?: number | null, fps?: number | null, density?: number | null, rotation?: number | null, secure?: boolean | null): GetDisplayResponse & LegacyMessage
        decode(value: LegacyBinary): GetDisplayResponse & LegacyMessage
    }
    Property: {
        new(fields?: Partial<Property>): Property & LegacyMessage
        new(name?: string | null, value?: string | null): Property & LegacyMessage
        decode(value: LegacyBinary): Property & LegacyMessage
    }
    GetPropertiesRequest: {
        new(fields?: Partial<GetPropertiesRequest>): GetPropertiesRequest & LegacyMessage
        new(properties?: string[] | null): GetPropertiesRequest & LegacyMessage
        decode(value: LegacyBinary): GetPropertiesRequest & LegacyMessage
    }
    GetPropertiesResponse: {
        new(fields?: Partial<GetPropertiesResponse>): GetPropertiesResponse & LegacyMessage
        new(success?: boolean | null, properties?: Property[] | null): GetPropertiesResponse & LegacyMessage
        decode(value: LegacyBinary): GetPropertiesResponse & LegacyMessage
    }
    DoIdentifyRequest: {
        new(fields?: Partial<DoIdentifyRequest>): DoIdentifyRequest & LegacyMessage
        new(serial?: string | null): DoIdentifyRequest & LegacyMessage
        decode(value: LegacyBinary): DoIdentifyRequest & LegacyMessage
    }
    DoIdentifyResponse: {
        new(fields?: Partial<DoIdentifyResponse>): DoIdentifyResponse & LegacyMessage
        new(success?: boolean | null): DoIdentifyResponse & LegacyMessage
        decode(value: LegacyBinary): DoIdentifyResponse & LegacyMessage
    }
    GetAccountsRequest: {
        new(fields?: Partial<GetAccountsRequest>): GetAccountsRequest & LegacyMessage
        new(type?: string | null): GetAccountsRequest & LegacyMessage
        decode(value: LegacyBinary): GetAccountsRequest & LegacyMessage
    }
    GetAccountsResponse: {
        new(fields?: Partial<GetAccountsResponse>): GetAccountsResponse & LegacyMessage
        new(success?: boolean | null, accounts?: string[] | null): GetAccountsResponse & LegacyMessage
        decode(value: LegacyBinary): GetAccountsResponse & LegacyMessage
    }
    DoAddAccountMenuRequest: {
        new(fields?: Partial<DoAddAccountMenuRequest>): DoAddAccountMenuRequest & LegacyMessage
        new(): DoAddAccountMenuRequest & LegacyMessage
        decode(value: LegacyBinary): DoAddAccountMenuRequest & LegacyMessage
    }
    DoAddAccountMenuResponse: {
        new(fields?: Partial<DoAddAccountMenuResponse>): DoAddAccountMenuResponse & LegacyMessage
        new(success?: boolean | null): DoAddAccountMenuResponse & LegacyMessage
        decode(value: LegacyBinary): DoAddAccountMenuResponse & LegacyMessage
    }
    DoRemoveAccountRequest: {
        new(fields?: Partial<DoRemoveAccountRequest>): DoRemoveAccountRequest & LegacyMessage
        new(type?: string | null, account?: string | null): DoRemoveAccountRequest & LegacyMessage
        decode(value: LegacyBinary): DoRemoveAccountRequest & LegacyMessage
    }
    DoRemoveAccountResponse: {
        new(fields?: Partial<DoRemoveAccountResponse>): DoRemoveAccountResponse & LegacyMessage
        new(success?: boolean | null): DoRemoveAccountResponse & LegacyMessage
        decode(value: LegacyBinary): DoRemoveAccountResponse & LegacyMessage
    }
    SetRingerModeRequest: {
        new(fields?: Partial<SetRingerModeRequest>): SetRingerModeRequest & LegacyMessage
        new(mode?: RingerMode | null): SetRingerModeRequest & LegacyMessage
        decode(value: LegacyBinary): SetRingerModeRequest & LegacyMessage
    }
    SetRingerModeResponse: {
        new(fields?: Partial<SetRingerModeResponse>): SetRingerModeResponse & LegacyMessage
        new(success?: boolean | null): SetRingerModeResponse & LegacyMessage
        decode(value: LegacyBinary): SetRingerModeResponse & LegacyMessage
    }
    GetRingerModeRequest: {
        new(fields?: Partial<GetRingerModeRequest>): GetRingerModeRequest & LegacyMessage
        new(): GetRingerModeRequest & LegacyMessage
        decode(value: LegacyBinary): GetRingerModeRequest & LegacyMessage
    }
    GetRingerModeResponse: {
        new(fields?: Partial<GetRingerModeResponse>): GetRingerModeResponse & LegacyMessage
        new(success?: boolean | null, mode?: RingerMode | null): GetRingerModeResponse & LegacyMessage
        decode(value: LegacyBinary): GetRingerModeResponse & LegacyMessage
    }
    SetWifiEnabledRequest: {
        new(fields?: Partial<SetWifiEnabledRequest>): SetWifiEnabledRequest & LegacyMessage
        new(enabled?: boolean | null): SetWifiEnabledRequest & LegacyMessage
        decode(value: LegacyBinary): SetWifiEnabledRequest & LegacyMessage
    }
    SetWifiEnabledResponse: {
        new(fields?: Partial<SetWifiEnabledResponse>): SetWifiEnabledResponse & LegacyMessage
        new(success?: boolean | null): SetWifiEnabledResponse & LegacyMessage
        decode(value: LegacyBinary): SetWifiEnabledResponse & LegacyMessage
    }
    GetWifiStatusRequest: {
        new(fields?: Partial<GetWifiStatusRequest>): GetWifiStatusRequest & LegacyMessage
        new(): GetWifiStatusRequest & LegacyMessage
        decode(value: LegacyBinary): GetWifiStatusRequest & LegacyMessage
    }
    GetWifiStatusResponse: {
        new(fields?: Partial<GetWifiStatusResponse>): GetWifiStatusResponse & LegacyMessage
        new(success?: boolean | null, status?: boolean | null): GetWifiStatusResponse & LegacyMessage
        decode(value: LegacyBinary): GetWifiStatusResponse & LegacyMessage
    }
    GetRootStatusRequest: {
        new(fields?: Partial<GetRootStatusRequest>): GetRootStatusRequest & LegacyMessage
        new(): GetRootStatusRequest & LegacyMessage
        decode(value: LegacyBinary): GetRootStatusRequest & LegacyMessage
    }
    GetRootStatusResponse: {
        new(fields?: Partial<GetRootStatusResponse>): GetRootStatusResponse & LegacyMessage
        new(success?: boolean | null, status?: boolean | null): GetRootStatusResponse & LegacyMessage
        decode(value: LegacyBinary): GetRootStatusResponse & LegacyMessage
    }
    SetBluetoothEnabledRequest: {
        new(fields?: Partial<SetBluetoothEnabledRequest>): SetBluetoothEnabledRequest & LegacyMessage
        new(enabled?: boolean | null): SetBluetoothEnabledRequest & LegacyMessage
        decode(value: LegacyBinary): SetBluetoothEnabledRequest & LegacyMessage
    }
    SetBluetoothEnabledResponse: {
        new(fields?: Partial<SetBluetoothEnabledResponse>): SetBluetoothEnabledResponse & LegacyMessage
        new(success?: boolean | null): SetBluetoothEnabledResponse & LegacyMessage
        decode(value: LegacyBinary): SetBluetoothEnabledResponse & LegacyMessage
    }
    GetBluetoothStatusRequest: {
        new(fields?: Partial<GetBluetoothStatusRequest>): GetBluetoothStatusRequest & LegacyMessage
        new(): GetBluetoothStatusRequest & LegacyMessage
        decode(value: LegacyBinary): GetBluetoothStatusRequest & LegacyMessage
    }
    GetBluetoothStatusResponse: {
        new(fields?: Partial<GetBluetoothStatusResponse>): GetBluetoothStatusResponse & LegacyMessage
        new(success?: boolean | null, status?: boolean | null): GetBluetoothStatusResponse & LegacyMessage
        decode(value: LegacyBinary): GetBluetoothStatusResponse & LegacyMessage
    }
    DoCleanBluetoothBondedDevicesRequest: {
        new(fields?: Partial<DoCleanBluetoothBondedDevicesRequest>): DoCleanBluetoothBondedDevicesRequest & LegacyMessage
        new(): DoCleanBluetoothBondedDevicesRequest & LegacyMessage
        decode(value: LegacyBinary): DoCleanBluetoothBondedDevicesRequest & LegacyMessage
    }
    DoCleanBluetoothBondedDevicesResponse: {
        new(fields?: Partial<DoCleanBluetoothBondedDevicesResponse>): DoCleanBluetoothBondedDevicesResponse & LegacyMessage
        new(success?: boolean | null): DoCleanBluetoothBondedDevicesResponse & LegacyMessage
        decode(value: LegacyBinary): DoCleanBluetoothBondedDevicesResponse & LegacyMessage
    }
    GetSdStatusRequest: {
        new(fields?: Partial<GetSdStatusRequest>): GetSdStatusRequest & LegacyMessage
        new(): GetSdStatusRequest & LegacyMessage
        decode(value: LegacyBinary): GetSdStatusRequest & LegacyMessage
    }
    GetSdStatusResponse: {
        new(fields?: Partial<GetSdStatusResponse>): GetSdStatusResponse & LegacyMessage
        new(success?: boolean | null, mounted?: boolean | null): GetSdStatusResponse & LegacyMessage
        decode(value: LegacyBinary): GetSdStatusResponse & LegacyMessage
    }
    SetMasterMuteRequest: {
        new(fields?: Partial<SetMasterMuteRequest>): SetMasterMuteRequest & LegacyMessage
        new(enabled?: boolean | null): SetMasterMuteRequest & LegacyMessage
        decode(value: LegacyBinary): SetMasterMuteRequest & LegacyMessage
    }
    SetMasterMuteResponse: {
        new(fields?: Partial<SetMasterMuteResponse>): SetMasterMuteResponse & LegacyMessage
        new(success?: boolean | null): SetMasterMuteResponse & LegacyMessage
        decode(value: LegacyBinary): SetMasterMuteResponse & LegacyMessage
    }
    KeyEventRequest: {
        new(fields?: Partial<KeyEventRequest>): KeyEventRequest & LegacyMessage
        new(event?: KeyEvent | null, keyCode?: number | null, shiftKey?: boolean | null, ctrlKey?: boolean | null, altKey?: boolean | null, metaKey?: boolean | null, symKey?: boolean | null, functionKey?: boolean | null, capsLockKey?: boolean | null, scrollLockKey?: boolean | null, numLockKey?: boolean | null): KeyEventRequest & LegacyMessage
        decode(value: LegacyBinary): KeyEventRequest & LegacyMessage
    }
    DoTypeRequest: {
        new(fields?: Partial<DoTypeRequest>): DoTypeRequest & LegacyMessage
        new(text?: string | null): DoTypeRequest & LegacyMessage
        decode(value: LegacyBinary): DoTypeRequest & LegacyMessage
    }
    SetRotationRequest: {
        new(fields?: Partial<SetRotationRequest>): SetRotationRequest & LegacyMessage
        new(rotation?: number | null, lock?: boolean | null): SetRotationRequest & LegacyMessage
        decode(value: LegacyBinary): SetRotationRequest & LegacyMessage
    }
    DoWakeRequest: {
        new(fields?: Partial<DoWakeRequest>): DoWakeRequest & LegacyMessage
        new(): DoWakeRequest & LegacyMessage
        decode(value: LegacyBinary): DoWakeRequest & LegacyMessage
    }
}
