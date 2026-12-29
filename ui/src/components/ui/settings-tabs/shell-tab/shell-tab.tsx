import { useTranslation } from 'react-i18next'
import { observer } from 'mobx-react-lite'
import { useInjection } from 'inversify-react'
import { IconButton, Placeholder, Search } from '@vkontakte/vkui'
import { Icon20ChevronRightOutline, Icon20DeleteOutline, Icon20Play, Icon28InboxOutline } from '@vkontakte/icons'

import { LocalizedPagination } from '@/components/lib/localized-pagination'
import { BaseSelect } from '@/components/lib/base-select'
import { TitledValue } from '@/components/lib/titled-value'
import { ContentCard } from '@/components/lib/content-card'
import { ConditionalRender } from '@/components/lib/conditional-render'

import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import { PAGE_SIZE_OPTIONS } from '@/constants/page-size-options'

import { ShellList } from './shell-list'

import styles from './shell-tab.module.css'

import type { KeyboardEvent } from 'react'

export const ShellTab = observer(() => {
  const { t } = useTranslation()

  const shellSettingsService = useInjection(CONTAINER_IDS.shellSettingsService)
  const { isLoading: isDevicesLoading } = shellSettingsService.devicesQueryResult

  const onPressEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      shellSettingsService.runShellCommand()
    }
  }

  return (
    <ContentCard
      afterButtonIcon={<Icon20DeleteOutline />}
      afterTooltipText={t('Clear')}
      before={<Icon20ChevronRightOutline />}
      helpTooltipText={t('Execute adb shell command on the devices you use')}
      isAfterButtonDisabled={shellSettingsService.isPaginatedItemsEmpty}
      title={t('Shell')}
      onAfterButtonClick={() => shellSettingsService.clear()}
    >
      {/* The command first: it is what the tab is for; it runs on every device listed below, the ones the user holds */}
      <label className={styles.commandBar}>
        <span aria-hidden='true' className={styles.prompt}>
          $
        </span>
        <input
          aria-label={t('Type a command')}
          autoCapitalize='off'
          autoComplete='off'
          className={styles.commandInput}
          placeholder={t('Type a command')}
          spellCheck={false}
          value={shellSettingsService.command}
          onChange={(event) => shellSettingsService.setCommand(event.target.value)}
          onKeyDown={onPressEnter}
        />
        <IconButton
          disabled={!shellSettingsService.command}
          label='run shell command'
          onClick={() => shellSettingsService.runShellCommand()}
        >
          <Icon20Play />
        </IconButton>
      </label>
      <div className={styles.toolbar}>
        <Search
          className={styles.search}
          clearLabel={t('Clear')}
          placeholder={t('Search')}
          value={shellSettingsService.globalFilter}
          onChange={(event) => shellSettingsService.setGlobalFilter(event.target.value)}
        />
        <TitledValue
          className={styles.titledValue}
          isValueLoading={isDevicesLoading}
          title={t('Displayed')}
          value={shellSettingsService.paginatedItems.length}
        />
      </div>
      <ShellList />
      <ConditionalRender conditions={[shellSettingsService.isPaginatedItemsEmpty]}>
        <Placeholder icon={<Icon28InboxOutline />}>{t('Empty')}</Placeholder>
      </ConditionalRender>
      <div className={styles.footer}>
        <ConditionalRender conditions={[shellSettingsService.totalPages > 1]}>
          <LocalizedPagination
            boundaryCount={1}
            currentPage={shellSettingsService.currentPage}
            navigationButtonsStyle='both'
            siblingCount={2}
            totalPages={shellSettingsService.totalPages}
            onChange={(page) => shellSettingsService.setCurrentPage(page)}
          />
        </ConditionalRender>
        <label className={styles.pageSize}>
          <span>{t('Per page')}</span>
          <BaseSelect
            options={PAGE_SIZE_OPTIONS}
            selectType='plain'
            stretched={false}
            value={shellSettingsService.pageSize}
            onChange={(value) => shellSettingsService.setPageSize(Number(value))}
          />
        </label>
      </div>
    </ContentCard>
  )
})
