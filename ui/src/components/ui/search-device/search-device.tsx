import { useEffect, useRef } from 'react'
import { IconButton, Input } from '@vkontakte/vkui'
import { Icon16Clear, Icon20Search } from '@vkontakte/icons'
import { useTranslation } from 'react-i18next'
import { observer } from 'mobx-react-lite'

import { DEVICE_COLUMNS } from '@/components/ui/device-table/columns'

import { deviceTableState } from '@/store/device-table-state'

import styles from './search-device.module.css'

import type { ChangeEvent, KeyboardEvent } from 'react'

export const SearchDevice = observer(() => {
  const textInput = useRef<HTMLInputElement>(null)
  const { t } = useTranslation()

  const onClear = () => {
    if (textInput.current) {
      deviceTableState.setGlobalFilter('')
      textInput.current.focus()
    }
  }

  const onSearchChange = (event: ChangeEvent<HTMLInputElement>) => {
    deviceTableState.setGlobalFilter(event.target.value)
  }

  // Escape clears the search and leaves the field
  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape') return

    deviceTableState.setGlobalFilter('')
    textInput.current?.blur()
  }

  // "/" jumps to the search from anywhere on the page, as on most sites with a list to search
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const isTyping = !!target?.closest('input, textarea, select, [contenteditable="true"]')

      if (event.key !== '/' || isTyping || event.metaKey || event.ctrlKey || event.altKey) return

      event.preventDefault()
      textInput.current?.focus()
    }

    document.addEventListener('keydown', onKeyDown)

    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <div className={styles.searchDevice}>
      <Input
        aria-keyshortcuts='/'
        before={<Icon20Search />}
        className={styles.search}
        getRef={textInput}
        list='columns-list'
        placeholder={t('Device search')}
        type='text'
        value={deviceTableState.globalFilter}
        after={
          deviceTableState.globalFilter ? (
            <IconButton hoverMode='opacity' label='Очистить поле' onClick={onClear}>
              <Icon16Clear />
            </IconButton>
          ) : (
            <kbd aria-hidden='true' className={styles.shortcut}>
              /
            </kbd>
          )
        }
        onChange={onSearchChange}
        onKeyDown={onSearchKeyDown}
      />
      <datalist id='columns-list'>
        {DEVICE_COLUMNS.map((item) => (
          <option key={item.id} value={`${item.id}:`}>
            {item.meta?.columnName}
          </option>
        ))}
      </datalist>
    </div>
  )
})
