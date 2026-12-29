import cn from 'classnames'
import { Skeleton } from '@vkontakte/vkui'
import {
  Icon28CheckCircleDeviceOutline,
  Icon28Users3Outline,
  Icon28UserCircleOutline,
  Icon28DevicesOutline,
} from '@vkontakte/icons'

import { ConditionalRender } from '@/components/lib/conditional-render'
import { sectionClassName } from '@/components/lib/glass-surface'

import { StatisticCardIcon } from './types'

import styles from './statistic-card.module.css'

const STATISTIC_ICON_MAP = {
  [StatisticCardIcon.DEVICES_OUTLINE]: <Icon28DevicesOutline height={22} width={22} />,
  [StatisticCardIcon.CHECK_CIRCLE_DEVICE_OUTLINE]: <Icon28CheckCircleDeviceOutline height={22} width={22} />,
  [StatisticCardIcon.USERS_OUTLINE]: <Icon28Users3Outline height={22} width={22} />,
  [StatisticCardIcon.USER_CIRCLE_OUTLINE]: <Icon28UserCircleOutline height={22} width={22} />,
}

const APPEARANCE_COLOR_MAP = {
  ['accent']: 'var(--ds-color-accent)',
  ['accent-green']: 'var(--ds-color-positive)',
  ['accent-red']: 'var(--ds-color-negative)',
  ['neutral']: 'var(--vkui--color_icon_secondary)',
}

type StatisticCardProps = {
  icon?: StatisticCardIcon
  text?: string
  value?: string | number
  color?: string
  appearance?: 'accent' | 'neutral' | 'accent-green' | 'accent-red' | 'custom'
  className?: string
  /** Makes the tile a toggle, as a quick filter */
  onClick?: () => void
  selected?: boolean
}

/** A tile with a number: a tinted icon, a caption and the value in large type */
export const StatisticCard = ({
  text,
  value,
  className,
  color,
  appearance = 'custom',
  icon = StatisticCardIcon.DEVICES_OUTLINE,
  onClick,
  selected = false,
}: StatisticCardProps) => {
  const tint = appearance === 'custom' ? color || APPEARANCE_COLOR_MAP.accent : APPEARANCE_COLOR_MAP[appearance]

  const Tag = onClick ? 'button' : 'div'

  return (
    <Tag
      aria-pressed={onClick ? selected : undefined}
      type={onClick ? 'button' : undefined}
      className={cn(className, styles.statisticCard, sectionClassName({ interactive: !!onClick }), {
        [styles.selected]: selected,
      })}
      onClick={onClick}
    >
      <span className={styles.icon} style={{ color: tint }}>
        {STATISTIC_ICON_MAP[icon]}
      </span>
      <span className={styles.body}>
        <ConditionalRender conditions={[!!text]}>
          <span className={styles.caption}>{text}</span>
        </ConditionalRender>
        <ConditionalRender conditions={[!text]}>
          <Skeleton height={14} width={100} />
        </ConditionalRender>
        <ConditionalRender conditions={[value !== undefined]}>
          <span className={styles.value}>{value}</span>
        </ConditionalRender>
        <ConditionalRender conditions={[value === undefined]}>
          <Skeleton height={28} width={40} />
        </ConditionalRender>
      </span>
    </Tag>
  )
}
