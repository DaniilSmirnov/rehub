import cn from 'classnames'
import { flexRender } from '@tanstack/react-table'

import { sectionClassName } from '@/components/lib/glass-surface'

import { isDeviceInactive } from '@/lib/utils/is-device-inactive.util'

import { DeviceTableColumnIds } from './types'

import styles from './device-cards.module.css'

import type { Header, Row } from '@tanstack/react-table'
import type { DeviceState } from '@/types/enums/device-state.enum'
import type { DeviceTableRow } from '@/types/device-table-row.type'

type DeviceCardsProps = {
  rows: Row<DeviceTableRow>[]
  headers: Header<DeviceTableRow, unknown>[]
}

const TITLE_COLUMNS: string[] = [DeviceTableColumnIds.PRODUCT, DeviceTableColumnIds.STATE]

/**
 * The device list as a grid of cards. A card shows the same columns the table does, chosen with Customize:
 * the product and status on top, the rest as a list of properties.
 */
export const DeviceCards = ({ rows, headers }: DeviceCardsProps) => {
  const headerById = new Map(headers.map((header) => [header.column.id, header]))

  return (
    <div className={styles.grid}>
      {rows.map((row) => {
        const cells = row.getVisibleCells()
        const productCell = cells.find((cell) => cell.column.id === DeviceTableColumnIds.PRODUCT)
        const stateCell = cells.find((cell) => cell.column.id === DeviceTableColumnIds.STATE)
        const deviceState = row.getValue<DeviceState>(DeviceTableColumnIds.STATE)

        return (
          <article
            key={row.id}
            id='deviceCard'
            className={cn(styles.card, sectionClassName(), {
              [styles.inactive]: deviceState && isDeviceInactive(deviceState),
            })}
          >
            <header className={styles.head}>
              <div className={styles.title}>
                {productCell && flexRender(productCell.column.columnDef.cell, productCell.getContext())}
              </div>
              {stateCell && flexRender(stateCell.column.columnDef.cell, stateCell.getContext())}
            </header>
            <dl className={styles.properties}>
              {cells
                .filter((cell) => !TITLE_COLUMNS.includes(cell.column.id))
                .map((cell) => {
                  const header = headerById.get(cell.column.id)

                  return (
                    <div key={cell.id} className={styles.property}>
                      <dt>{header && flexRender(header.column.columnDef.header, header.getContext())}</dt>
                      <dd>{flexRender(cell.column.columnDef.cell, cell.getContext())}</dd>
                    </div>
                  )
                })}
            </dl>
          </article>
        )
      })}
    </div>
  )
}
