import { render, renderHook, screen } from '@testing-library/react'
import { flexRender, getCoreRowModel, getSortedRowModel, useReactTable } from '@tanstack/react-table'

import { createTypedColumnHelper } from './typed-column-helper.util'

import type { ColumnDef } from '@tanstack/react-table'

describe('typed table columns', () => {
  it('sorts by the projection and renders cells with their own value types', () => {
    type Item = { name: string; count: number }
    const helper = createTypedColumnHelper<Item>()
    const columns: ColumnDef<Item>[] = [
      helper.accessor((item) => item.count, { id: 'count', cell: ({ getValue }) => getValue().toFixed(1) }),
      helper.accessor((item) => item.name, { id: 'name', cell: ({ getValue }) => getValue().toUpperCase() }),
    ]
    const data: Item[] = [
      { name: 'first', count: 1 },
      { name: 'second', count: 20 },
    ]
    const { result } = renderHook(() =>
      useReactTable({
        data,
        columns,
        state: { sorting: [{ id: 'count', desc: true }] },
        getCoreRowModel: getCoreRowModel(),
        getSortedRowModel: getSortedRowModel(),
      })
    )
    const row = result.current.getRowModel().rows[0]

    expect(row.original.name).toBe('second')
    render(
      <div>
        {row.getVisibleCells().map((cell) => (
          <span key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</span>
        ))}
      </div>
    )
    expect(screen.getByText('20.0')).toBeInTheDocument()
    expect(screen.getByText('SECOND')).toBeInTheDocument()
  })
})
