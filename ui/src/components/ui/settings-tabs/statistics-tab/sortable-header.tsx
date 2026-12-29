import cn from 'classnames'
import { Icon12ArrowDown, Icon12ArrowUp } from '@vkontakte/icons'

import styles from './statistics-tab.module.css'

import type { ReactNode } from 'react'
import type { SortState } from './use-sorted-rows'

type SortableHeaderProps<K extends string> = {
  sortKey: K
  sort: SortState<K>
  onSort: (key: K) => void
  numeric?: boolean
  children: ReactNode
}

export const SortableHeader = <K extends string>({
  sortKey,
  sort,
  onSort,
  numeric,
  children,
}: SortableHeaderProps<K>) => {
  const isSorted = sort.key === sortKey
  const ariaSort = isSorted ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'

  return (
    <th aria-sort={ariaSort} className={cn({ [styles.numeric]: numeric })}>
      <button className={styles.sortButton} type='button' onClick={() => onSort(sortKey)}>
        {children}
        {isSorted && (sort.direction === 'asc' ? <Icon12ArrowUp /> : <Icon12ArrowDown />)}
      </button>
    </th>
  )
}
