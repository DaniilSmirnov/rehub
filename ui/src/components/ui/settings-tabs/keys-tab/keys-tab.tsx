import { AdbKeysControl } from './adb-keys-control'
import { AccessTokensControl } from './access-tokens-control'

import styles from './keys-tab.module.css'

export const KeysTab = () => (
  <div className={styles.keysTab}>
    <AccessTokensControl />
    <AdbKeysControl />
  </div>
)
