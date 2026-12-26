import { useMemo, useState } from 'react'

export type SortDirection = 'asc' | 'desc'

export type SortState<K extends string> = { key: K; direction: SortDirection }

type SortValue = string | number | undefined

/* Sorts rows by a column; a click on the sorted column flips the direction, on another one sorts it descending */
export const useSortedRows = <T, K extends string>(
  rows: T[],
  getValue: (row: T, key: K) => SortValue,
  initial: SortState<K>
) => {
  const [sort, setSort] = useState<SortState<K>>(initial)

  const sorted = useMemo(() => {
    const factor = sort.direction === 'asc' ? 1 : -1

    return [...rows].sort((a, b) => {
      const left = getValue(a, sort.key)
      const right = getValue(b, sort.key)

      // Rows without a value go last whatever the direction
      if (left === undefined || right === undefined) return left === right ? 0 : left === undefined ? 1 : -1

      if (typeof left === 'number' && typeof right === 'number') return (left - right) * factor

      return String(left).localeCompare(String(right)) * factor
    })
  }, [rows, sort, getValue])

  const toggleSort = (key: K) =>
    setSort((prev) => ({ key, direction: prev.key === key && prev.direction === 'desc' ? 'asc' : 'desc' }))

  return { sorted, sort, toggleSort }
}
