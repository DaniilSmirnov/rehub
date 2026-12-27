import cn from 'classnames'

import styles from './marquee.module.css'

import type { ReactNode } from 'react'
import type { MarqueeVariant } from './types'

const MARQUEE_COLOR_MAP: Record<MarqueeVariant, string> = {
  ['Error']: styles.critical,
  ['Warn']: styles.warning,
  ['Info']: styles.information,
}

type MarqueeProps = {
  children: ReactNode
  variant: MarqueeVariant
}

export const Marquee = ({ children, variant }: MarqueeProps) => (
  <div className={cn(styles.marquee, MARQUEE_COLOR_MAP[variant])}>
    <span className={styles.text}>{children}</span>
    <span className={styles.text}>{children}</span>
  </div>
)
