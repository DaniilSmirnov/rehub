import { makeAutoObservable } from 'mobx'
import { makePersistable } from 'mobx-persist-store'

import { COLUMN_VISIBILITY_DEFAULT } from '@/components/ui/device-table/constants'

import type { VisibilityState } from '@tanstack/react-table'

export type DeviceListView = 'table' | 'cards'

class DeviceTableState {
  globalFilter = ''
  view: DeviceListView = 'table'
  filteredDeviceCount = 0
  columnVisibility: VisibilityState = COLUMN_VISIBILITY_DEFAULT

  constructor() {
    makeAutoObservable(this)
    makePersistable(this, {
      name: 'columnVisibility',
      properties: ['columnVisibility', 'view'],
      storage: window.localStorage,
    })
  }

  setView(view: DeviceListView): void {
    this.view = view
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
