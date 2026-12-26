import { formatPercent } from './format-duration'

import styles from './statistics-tab.module.css'

export const UtilizationBar = ({ value }: { value: number }) => (
  <span className={styles.utilization}>
    <span className={styles.utilizationTrack}>
      <span className={styles.utilizationFill} style={{ width: `${Math.min(value, 1) * 100}%` }} />
    </span>
    <span className={styles.utilizationValue}>{formatPercent(value)}</span>
  </span>
)
