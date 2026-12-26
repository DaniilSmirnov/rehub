import cn from 'classnames'

import styles from './status-label.module.css'

import type { ReactNode } from 'react'

type StatusLabelProps = {
  tone: 'positive' | 'negative' | 'neutral'
  children: ReactNode
}

/** A state that is not an action, such as Busy or Offline: a coloured dot and a label, not a disabled button */
export const StatusLabel = ({ tone, children }: StatusLabelProps) => (
  <span className={cn(styles.statusLabel, styles[tone])}>{children}</span>
)
