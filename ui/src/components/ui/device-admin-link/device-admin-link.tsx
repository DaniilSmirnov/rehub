import { Link } from 'react-router'
import { observer } from 'mobx-react-lite'
import { useTranslation } from 'react-i18next'
import { useInjection } from 'inversify-react'
import { Button } from '@vkontakte/vkui'
import { Icon20WrenchOutline, Icon24GearOutline } from '@vkontakte/icons'

import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import { getSettingsDeviceRoute } from '@/constants/route-paths'

type DeviceAdminLinkProps = {
  serial: string
  className?: string
  /** Bigger icon for the device page top bar, opened in a new tab so the device session is kept */
  inTopBar?: boolean
}

/** Link to the device in the admin settings (Settings → Devices); rendered only for admins */
export const DeviceAdminLink = observer(({ serial, className, inTopBar = false }: DeviceAdminLinkProps) => {
  const { t } = useTranslation()
  const { isAdmin } = useInjection(CONTAINER_IDS.currentUserProfileStore)

  if (!isAdmin || !serial) return null

  return (
    <Link
      aria-label={t('Device administration')}
      rel={inTopBar ? 'noopener' : undefined}
      target={inTopBar ? '_blank' : undefined}
      title={t('Device administration')}
      to={getSettingsDeviceRoute(serial)}
    >
      <Button
        appearance={inTopBar ? 'neutral' : 'accent'}
        before={inTopBar ? <Icon24GearOutline /> : <Icon20WrenchOutline />}
        borderRadiusMode={inTopBar ? 'inherit' : undefined}
        className={className}
        mode={inTopBar ? 'tertiary' : 'link'}
        size={inTopBar ? undefined : 's'}
      />
    </Link>
  )
})
