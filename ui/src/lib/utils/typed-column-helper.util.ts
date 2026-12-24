import type { ReactNode } from 'react'
import type { ColumnDef, DisplayColumnDef, Row } from '@tanstack/react-table'

type ColumnOptions<Data, Value> = Omit<DisplayColumnDef<Data, unknown>, 'cell'> & {
  id: string
  cell: (context: { row: Row<Data>; getValue: () => Value }) => ReactNode
}

// Keep each cell's projection typed while exposing unknown values to the heterogeneous table.
export const createTypedColumnHelper = <Data>() => ({
  accessor<Value>(read: (row: Data) => Value, options: ColumnOptions<Data, Value>): ColumnDef<Data> {
    return {
      ...options,
      accessorFn: read,
      cell: ({ row }) => options.cell({ row, getValue: () => read(row.original) }),
    }
  },
})
