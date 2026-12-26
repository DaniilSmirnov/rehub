import { makeAutoObservable } from 'mobx'
import { makePersistable } from 'mobx-persist-store'

import { COLUMN_VISIBILITY_DEFAULT } from '@/components/ui/device-table/constants'

import type { VisibilityState } from '@tanstack/react-table'
import type { DeviceQuickFilter } from '@/lib/utils/matches-device-quick-filter.util'

export type DeviceListView = 'table' | 'cards'

/* A phone has no room for the table: until a person picks a view, it shows cards there */
const NARROW_SCREEN_QUERY = '(width <= 767px)'

class DeviceTableState {
  globalFilter = ''
  quickFilter: DeviceQuickFilter = 'all'
  /** The view a person picked, or null for the default of their screen */
  chosenView: DeviceListView | null = null
  filteredDeviceCount = 0
  columnVisibility: VisibilityState = COLUMN_VISIBILITY_DEFAULT

  constructor() {
    makeAutoObservable(this)
    makePersistable(this, {
      name: 'columnVisibility',
      properties: ['columnVisibility', 'chosenView'],
      storage: window.localStorage,
    })
  }

  get view(): DeviceListView {
    if (this.chosenView) return this.chosenView

    return window.matchMedia?.(NARROW_SCREEN_QUERY).matches ? 'cards' : 'table'
  }

  setView(view: DeviceListView): void {
    this.chosenView = view
  }

  setQuickFilter(filter: DeviceQuickFilter): void {
    this.quickFilter = filter
  }

  get hasFilters(): boolean {
    return this.quickFilter !== 'all' || this.globalFilter !== ''
  }

  resetFilters(): void {
    this.quickFilter = 'all'
    this.globalFilter = ''
  }

  setGlobalFilter(filter: string): void {
    this.globalFilter = filter
  }

  setFilteredDeviceCount(value: number): void {
    this.filteredDeviceCount = value
  }

  setColumnVisibility(visibility: VisibilityState | ((visibility: VisibilityState) => VisibilityState)): void {
    if (typeof visibility === 'function') {
      this.columnVisibility = visibility(this.columnVisibility)

      return
    }

    this.columnVisibility = { ...this.columnVisibility, ...visibility }
  }
}

export const deviceTableState = new DeviceTableState()
