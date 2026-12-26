import { useState } from 'react'
import { observer } from 'mobx-react-lite'
import { useInjection } from 'inversify-react'
import cn from 'classnames'
import { Link, NavLink } from 'react-router'
import { useTranslation } from 'react-i18next'
import { Button, Tappable } from '@vkontakte/vkui'
import {
  Icon24MailOutline,
  Icon24HelpOutline,
  Icon28DevicesOutline,
  Icon28SettingsOutline,
  Icon20DoorEnterArrowRightOutline,
  Icon56WebDeviceOutline,
} from '@vkontakte/icons'

import { WarningModal } from '@/components/ui/modals'
import { DynamicLogo } from '@/components/lib/dynamic-logo'
import { glassClassName } from '@/components/lib/glass-surface'
import { ConditionalRender } from '@/components/lib/conditional-render'

import { useGetAuthUrl } from '@/lib/hooks/use-get-auth-url.hook'
import { useGetAuthDocs } from '@/lib/hooks/use-get-auth-docs.hook'
import { useGetAuthContact } from '@/lib/hooks/use-get-auth-contact.hook'
import { useGetAdditionalUrl } from '@/lib/hooks/use-get-additional-url.hook'
import { authStore } from '@/store/auth-store'
import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import { getAuthRoute, getDevicesRoute, getMainRoute, getSettingsRoute } from '@/constants/route-paths'

import styles from './app-sidebar.module.css'

import type { ReactElement } from 'react'

type NavItemProps = {
  to: string
  label: string
  icon: ReactElement
}

const NavItem = ({ to, label, icon }: NavItemProps) => (
  <NavLink className={styles.navLink} to={to}>
    {({ isActive }) => (
      <Button
        align='left'
        aria-label={label}
        before={icon}
        className={cn(styles.item, { [styles.itemActive]: isActive, dsGlassSelection: isActive })}
        mode='tertiary'
        size='l'
        stretched
      >
        <span className={styles.label}>{label}</span>
      </Button>
    )}
  </NavLink>
)

/**
 * The app's navigation: a floating Liquid Glass sidebar on a wide screen, an icon rail on a medium one
 * and a tab bar at the bottom of a phone screen. It keeps the id the e2e tests look for.
 */
export const AppSidebar = observer(() => {
  const { t } = useTranslation()
  const { data: authUrl } = useGetAuthUrl()
  const { data: authDocs } = useGetAuthDocs()
  const { data: additionalUrl } = useGetAdditionalUrl()
  const { data: authContact } = useGetAuthContact()
  const [isConfirmationOpen, setIsConfirmationOpen] = useState(false)
  const { profileQueryResult } = useInjection(CONTAINER_IDS.currentUserProfileStore)
  const user = profileQueryResult.data

  const onLogout = () => {
    if (authUrl?.includes('openid')) {
      setIsConfirmationOpen(true)

      return
    }

    authStore.logout()
    window.location.assign(getAuthRoute())
  }

  return (
    <aside aria-label={t('Navigation')} className={cn(styles.sidebar, glassClassName())} id='mainPageHeader'>
      <Link className={styles.logoLink} to={getMainRoute()}>
        <Tappable activeMode='opacity' focusVisibleMode='outside' hoverMode='opacity' onClick={() => {}}>
          <DynamicLogo className={styles.logo} height={30} width={112} />
        </Tappable>
      </Link>
      <nav className={styles.primary}>
        <ConditionalRender conditions={[!!additionalUrl?.length]}>
          <NavItem
            icon={<Icon56WebDeviceOutline height={24} width={24} />}
            label={t('Browsers')}
            to={additionalUrl || ''}
          />
        </ConditionalRender>
        <NavItem icon={<Icon28DevicesOutline height={24} width={24} />} label={t('Devices')} to={getDevicesRoute()} />
        <NavItem
          icon={<Icon28SettingsOutline height={24} width={24} />}
          label={t('Settings')}
          to={getSettingsRoute()}
        />
      </nav>
      <div className={styles.secondary}>
        {/* Who is signed in: it decides which devices are "mine" and what the settings show */}
        <ConditionalRender conditions={[!!user?.name]}>
          <div className={styles.user} title={user?.email}>
            <span aria-hidden='true' className={styles.avatar}>
              {user?.name?.charAt(0).toUpperCase()}
            </span>
            <span className={styles.userText}>
              <span className={styles.userName}>{user?.name}</span>
              <span className={styles.userEmail}>{user?.email}</span>
            </span>
          </div>
        </ConditionalRender>
        <Button
          align='left'
          aria-label={t('reHub Support')}
          before={<Icon24MailOutline />}
          className={styles.item}
          Component='a'
          disabled={!authContact}
          href={authContact}
          mode='tertiary'
          size='l'
          target='_blank'
          stretched
        >
          <span className={styles.label}>{t('reHub Support')}</span>
        </Button>
        <Button
          align='left'
          aria-label={t('Help')}
          before={<Icon24HelpOutline />}
          className={styles.item}
          Component='a'
          disabled={!authDocs}
          href={authDocs}
          mode='tertiary'
          size='l'
          target='_blank'
          stretched
        >
          <span className={styles.label}>{t('Help')}</span>
        </Button>
        <Button
          align='left'
          aria-label={t('Logout')}
          before={<Icon20DoorEnterArrowRightOutline height={24} width={24} />}
          className={styles.item}
          mode='tertiary'
          size='l'
          stretched
          onClick={onLogout}
        >
          <span className={styles.label}>{t('Logout')}</span>
        </Button>
      </div>
      <WarningModal
        description={t('You are authenticated via an automatic login method')}
        isCancelShown={false}
        isOpen={isConfirmationOpen}
        title={t('Warning')}
        onClose={() => setIsConfirmationOpen(false)}
        onOk={async () => {
          window.location.assign(getMainRoute())
        }}
      />
    </aside>
  )
})
