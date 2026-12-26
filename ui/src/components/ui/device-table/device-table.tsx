import { useEffect, useMemo } from 'react'
import { Button, Placeholder, Skeleton } from '@vkontakte/vkui'
import { useTranslation } from 'react-i18next'
import { observer } from 'mobx-react-lite'
import { Icon56ErrorTriangleOutline, Icon56InboxOutline, Icon56SearchOutline } from '@vkontakte/icons'
import cn from 'classnames'
import { useInjection } from 'inversify-react'
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
} from '@tanstack/react-table'

import { ConditionalRender } from '@/components/lib/conditional-render'
import { TableWithStickyHeader } from '@/components/lib/table-with-sticky-header'
import { sectionClassName } from '@/components/lib/glass-surface'

import { resolveTableFilterValue } from '@/lib/utils/resolve-table-filter-value.util'
import { matchesDeviceQuickFilter } from '@/lib/utils/matches-device-quick-filter.util'
import { deviceTableState } from '@/store/device-table-state'
import { useDebounce } from '@/lib/hooks/use-debounce.hook'
import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import { DEFAULT_COLUMN_ORDER, DEVICE_TABLE_STICKY_OFFSET, ROW_HEIGHT } from './constants'

import { DEVICE_COLUMNS } from './columns'
import { TableBody } from './table-body'
import { DeviceCards } from './device-cards'
import { fuzzyFilter } from './helpers'

import styles from './device-table.module.css'

import type { DeviceTableRow } from '@/types/device-table-row.type'

export const DeviceTable = observer(() => {
  const { t } = useTranslation()
  const debouncedGlobalFilter = useDebounce(deviceTableState.globalFilter, 250)
  const { devicesQueryResult } = useInjection(CONTAINER_IDS.deviceListStore)

  const displayData = useMemo<DeviceTableRow[]>(
    () =>
      devicesQueryResult.isLoading
        ? Array(10).fill({})
        : (devicesQueryResult.data ?? []).filter((device) =>
            matchesDeviceQuickFilter(device, deviceTableState.quickFilter)
          ),
    [devicesQueryResult.isLoading, devicesQueryResult.data, deviceTableState.quickFilter]
  )
  const tableColumns = useMemo(
    () =>
      devicesQueryResult.isLoading
        ? DEVICE_COLUMNS.map((column) => ({
            ...column,
            cell: () => <Skeleton width='100%' />,
          }))
        : DEVICE_COLUMNS,
    [devicesQueryResult.isLoading]
  )

  const table = useReactTable({
    data: displayData,
    columns: tableColumns,
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getCoreRowModel: getCoreRowModel(),
    state: {
      columnVisibility: deviceTableState.columnVisibility,
    },
    onColumnVisibilityChange: deviceTableState.setColumnVisibility,
    globalFilterFn: 'fuzzy',
    filterFns: {
      fuzzy: fuzzyFilter,
    },
    initialState: {
      columnOrder: DEFAULT_COLUMN_ORDER,
      sorting: [
        {
          id: 'state',
          desc: false,
        },
        {
          id: 'product',
          desc: false,
        },
      ],
    },
  })

  const { rows } = table.getRowModel()

  useEffect(() => {
    const { globalFilter, columnFilters } = resolveTableFilterValue(debouncedGlobalFilter)

    const existingColumnFilters = columnFilters.filter((column) => {
      if (table.getColumn(column.id)) {
        return true
      }

      // NOTE: Здесь можно добавить логику, которая будет показывать ошибку о том, что такой колонки не существует
      return false
    })

    table.setGlobalFilter(globalFilter)
    table.setColumnFilters(existingColumnFilters)
  }, [debouncedGlobalFilter])

  useEffect(() => {
    deviceTableState.setFilteredDeviceCount(rows.length)
  }, [rows.length])

  const isCardView = deviceTableState.view === 'cards'
  const hasRows = (devicesQueryResult.isSuccess || devicesQueryResult.isLoading) && rows.length > 0

  return (
    <div className={cn(isCardView ? styles.cardsWrapper : [styles.tableWrapper, sectionClassName()])}>
      <ConditionalRender conditions={[isCardView, hasRows]}>
        <DeviceCards headers={table.getFlatHeaders()} rows={rows} />
      </ConditionalRender>
      <ConditionalRender conditions={[!isCardView]}>
        <TableWithStickyHeader
          className={styles.table}
          offsetTop={DEVICE_TABLE_STICKY_OFFSET}
          tableHeight={`${rows.length * ROW_HEIGHT + ROW_HEIGHT}px`}
        >
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <th
                    key={header.id}
                    role='button'
                    className={cn({
                      [styles.asc]: header.column.getIsSorted() === 'asc',
                      [styles.desc]: header.column.getIsSorted() === 'desc',
                      [styles.activeSort]: header.column.getIsSorted(),
                    })}
                    style={{
                      width: `${header.column.getSize()}px`,
                    }}
                    title={
                      header.column.getCanSort()
                        ? header.column.getNextSortingOrder() === 'asc'
                          ? 'Sort ascending'
                          : header.column.getNextSortingOrder() === 'desc'
                            ? 'Sort descending'
                            : 'Clear sort'
                        : undefined
                    }
                    onClick={header.column.getToggleSortingHandler()}
                  >
                    {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <ConditionalRender conditions={[hasRows]}>
            <TableBody isDataLoaded={devicesQueryResult.isSuccess} rows={rows} />
          </ConditionalRender>
        </TableWithStickyHeader>
      </ConditionalRender>
      <ConditionalRender
        conditions={[
          devicesQueryResult.isSuccess && rows.length === 0 && !devicesQueryResult.isLoading,
          !deviceTableState.hasFilters,
        ]}
      >
        <Placeholder icon={<Icon56InboxOutline />}>{t('No devices connected')}</Placeholder>
      </ConditionalRender>
      {/* Filters hid every device: say so and offer the way back, instead of "no devices connected" */}
      <ConditionalRender
        conditions={[
          devicesQueryResult.isSuccess && rows.length === 0 && !devicesQueryResult.isLoading,
          deviceTableState.hasFilters,
        ]}
      >
        <Placeholder
          icon={<Icon56SearchOutline />}
          action={
            <Button mode='secondary' size='m' onClick={() => deviceTableState.resetFilters()}>
              {t('Reset')}
            </Button>
          }
        >
          {t('No devices found')}
        </Placeholder>
      </ConditionalRender>
      <ConditionalRender conditions={[devicesQueryResult.isError]}>
        <Placeholder icon={<Icon56ErrorTriangleOutline />}>{t('Something went wrong')}</Placeholder>
      </ConditionalRender>
    </div>
  )
})
