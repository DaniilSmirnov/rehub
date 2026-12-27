import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'
import cn from 'classnames'
import { useTranslation } from 'react-i18next'
import { Group, HorizontalScroll, PanelHeader, Tabs, TabsItem } from '@vkontakte/vkui'

import { ConditionalRender } from '@/components/lib/conditional-render'
import { sectionClassName } from '@/components/lib/glass-surface'

import { isSamePath } from '@/lib/utils/is-same-path.util'

import styles from './tabs-panel.module.css'

import type { TabsContent } from './types'

type CommonTabsPanelProps<T> = {
  content: TabsContent[]
  className?: string
  routeSync?: T
  mode?: 'plain' | 'card'
  /**
   * `horizontal`: a segmented control above the content.
   * `vertical`: a list of sections beside the content, as in a settings app; a scrolling row on a phone.
   */
  orientation?: 'horizontal' | 'vertical'
}

type TabsPanelProps<T> = T extends false
  ? CommonTabsPanelProps<T> & { onChange: (tabId: string) => void; selectedTabId: string }
  : CommonTabsPanelProps<T> & { onChange?: never; selectedTabId?: never }

export const TabsPanel = <T extends boolean = false>({
  selectedTabId,
  onChange,
  content,
  className,
  routeSync,
  mode = 'card',
  orientation = 'horizontal',
}: TabsPanelProps<T>) => {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const tabsRef = useRef<HTMLDivElement>(null)

  // On a narrow screen the tab a page opened on can be out of view, also once admin tabs appear: show it
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const tab = tabsRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      let scroller = tab?.parentElement

      while (scroller && getComputedStyle(scroller).overflowX !== 'auto') scroller = scroller.parentElement

      if (!tab || !scroller) return

      const tabRect = tab.getBoundingClientRect()
      const scrollerRect = scroller.getBoundingClientRect()

      if (tabRect.right > scrollerRect.right) scroller.scrollLeft += tabRect.right - scrollerRect.right
    })

    return () => cancelAnimationFrame(frame)
  }, [content.filter((tab) => !tab.disabled).length])

  const onTabClick = (tabId: string) => {
    if (routeSync) {
      navigate(tabId)
    }

    onChange?.(tabId)
  }

  // A route tab id may be encoded differently from the URL a user opened, e.g. `127.0.0.1:5555` in a link
  const isSelected = (tabId: string) => (routeSync ? isSamePath(tabId, pathname) : tabId === selectedTabId)

  const panels = content.map((tab) => (
    <ConditionalRender key={tab.id} conditions={[isSelected(tab.id), !tab.disabled]}>
      <Group
        aria-controls={tab.ariaControls}
        aria-labelledby={tab.id}
        id={tab.ariaControls}
        mode={orientation === 'vertical' ? 'plain' : mode}
        role='tabpanel'
        separator='hide'
      >
        {tab.content}
      </Group>
    </ConditionalRender>
  ))

  if (orientation === 'vertical') {
    return (
      <div className={cn(styles.vertical, className)}>
        <div aria-orientation='vertical' className={cn(styles.sectionList, sectionClassName())} role='tablist'>
          {content.map((tab) => (
            <ConditionalRender key={tab.id} conditions={[!tab.disabled]}>
              <button
                aria-controls={tab.ariaControls}
                aria-selected={isSelected(tab.id)}
                className={styles.sectionItem}
                id={tab.id}
                role='tab'
                type='button'
                onClick={() => onTabClick(tab.id)}
              >
                <span className={styles.sectionIcon}>{tab.before}</span>
                <span className={styles.sectionTitle}>{t(tab.title)}</span>
                {tab.status !== undefined && <span className={styles.sectionStatus}>{tab.status}</span>}
              </button>
            </ConditionalRender>
          ))}
        </div>
        <div className={styles.verticalContent}>{panels}</div>
      </div>
    )
  }

  return (
    <>
      <PanelHeader className={cn(styles.tabsPanel, className)} delimiter='none' transparent>
        <Tabs getRootRef={tabsRef} layoutFillMode='shrinked' withScrollToSelectedTab>
          <HorizontalScroll arrowSize='m'>
            {content.map((tab) => (
              <ConditionalRender key={tab.id} conditions={[!tab.disabled]}>
                <TabsItem
                  key={tab.id}
                  aria-controls={tab.ariaControls}
                  before={tab.before}
                  disabled={tab.disabled}
                  id={tab.id}
                  selected={isSelected(tab.id)}
                  status={tab.status}
                  onClick={() => onTabClick(tab.id)}
                >
                  {t(tab.title)}
                </TabsItem>
              </ConditionalRender>
            ))}
          </HorizontalScroll>
        </Tabs>
      </PanelHeader>
      {panels}
    </>
  )
}
