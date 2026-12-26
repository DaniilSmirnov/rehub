import cn from 'classnames'
import { Tooltip } from '@vkontakte/vkui'

import styles from './device-buttons-control.module.css'

import type { ReactNode } from 'react'

type ControlRowProps = {
  label: ReactNode
  /** A small glyph on a tinted square, as in a settings list */
  icon?: ReactNode
  tint?: string
  /** Makes the whole row one button, for an action that opens something on the device */
  onClick?: () => void
  children?: ReactNode
}

/** A row of an inset grouped list: what it is on the left, the control on the right */
export const ControlRow = ({ label, icon, tint = 'var(--ds-color-accent)', onClick, children }: ControlRowProps) => {
  const content = (
    <>
      {icon && (
        <span aria-hidden='true' className={styles.rowIcon} style={{ color: tint }}>
          {icon}
        </span>
      )}
      <span className={styles.rowLabel}>{label}</span>
      {children && <span className={styles.rowControl}>{children}</span>}
    </>
  )

  if (onClick) {
    return (
      <button className={cn(styles.row, styles.rowButton)} type='button' onClick={onClick}>
        {content}
      </button>
    )
  }

  return <div className={styles.row}>{content}</div>
}

type Segment = {
  key: string
  label: string
  content: ReactNode
  appearance?: 'neutral' | 'negative'
  disabled?: boolean
  onClick: () => void
}

/**
 * Buttons for one setting side by side in a track, like a segmented control. They are actions, not a state:
 * the device does not report which one is in force
 */
export const SegmentedButtons = ({ label, segments }: { label: string; segments: Segment[] }) => (
  <span aria-label={label} className={styles.segmented} role='group'>
    {segments.map((segment) => (
      <Tooltip key={segment.key} appearance='accent' description={segment.label} placement='top'>
        <button
          aria-label={segment.label}
          className={cn(styles.segment, { [styles.segmentNegative]: segment.appearance === 'negative' })}
          disabled={segment.disabled}
          type='button'
          onClick={segment.onClick}
        >
          {segment.content}
        </button>
      </Tooltip>
    ))}
  </span>
)
