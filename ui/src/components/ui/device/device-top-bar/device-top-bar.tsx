import { useEffect, useState } from 'react'
import cn from 'classnames'
import { useNavigate } from 'react-router'
import { observer } from 'mobx-react-lite'
import { useTranslation } from 'react-i18next'
import { useInjection } from 'inversify-react'
import { ButtonGroup, EllipsisText, Flex, Button } from '@vkontakte/vkui'
import {
  Icon20CancelCircleOutline,
  Icon24VerticalRectangle9x16Outline,
  Icon28DevicesOutline,
  Icon24PictureInPicture16x9Outline,
  Icon24PictureInPictureOut16x9Outline,
} from '@vkontakte/icons'

import { WarningModal } from '@/components/ui/modals'
import { DeviceAdminLink } from '@/components/ui/device-admin-link'
import { ConditionalRender } from '@/components/lib/conditional-render'
import { glassClassName } from '@/components/lib/glass-surface'
import { DeviceAudioControl } from '@/components/ui/device-audio-control/device-audio-control'
import { ScreenQualitySelector } from '@/components/ui/screen-quality-selector'

import { CONTAINER_IDS } from '@/config/inversify/container-ids'
import { usePageTitle } from '@/lib/hooks/use-page-title.hook'

import { getMainRoute } from '@/constants/route-paths'

import styles from './device-top-bar.module.css'

interface DeviceTopBarProps {
  isPictureInPictureOpen?: boolean
  isPictureInPictureSupported?: boolean
  onPictureInPicture?: () => void
  onReturnToTab?: () => void
}

export const DeviceTopBar = observer((props: DeviceTopBarProps) => {
  const { isPictureInPictureOpen, isPictureInPictureSupported, onPictureInPicture, onReturnToTab } = props
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [isConfirmationOpen, setIsConfirmationOpen] = useState(false)

  const deviceScreenStore = useInjection(CONTAINER_IDS.deviceScreenStore)
  const deviceControlStore = useInjection(CONTAINER_IDS.deviceControlStore)
  const deviceBySerialStore = useInjection(CONTAINER_IDS.deviceBySerialStore)
  const deviceDisconnection = useInjection(CONTAINER_IDS.deviceDisconnection)

  const { data: device } = deviceBySerialStore.deviceQueryResult()

  const deviceTitle =
    device?.platform === 'Android' ? `${device?.manufacturer || ''} ${device?.marketName || ''}` : device?.model || ''
  const deviceSubtitle = [
    device?.platform && device.version ? `${device.platform} ${device.version}` : '',
    device?.serial,
  ]
    .filter(Boolean)
    .join(' · ')
  const currentRotation = `${t('Current rotation:')} ${deviceScreenStore.getScreenRotation}°`

  usePageTitle(deviceTitle)

  useEffect(() => {
    const onPopState = () => {
      window.history.pushState({ modalOpened: true }, '')

      setIsConfirmationOpen(true)
    }

    window.addEventListener('popstate', onPopState)
    window.history.pushState({ modalOpened: false }, '')

    return () => {
      window.removeEventListener('popstate', onPopState)
    }
  }, [])

  return (
    <div className={styles.deviceHeader} id='deviceTopBar'>
      <div className={styles.titleRow}>
        <Flex align='center' className={styles.deviceName} id='deviceName' noWrap>
          <Icon28DevicesOutline className={styles.icon} height={25} width={25} />
          <span className={styles.titleText}>
            <span className={styles.title}>{deviceTitle}</span>
            <EllipsisText className={styles.subtitle}>{deviceSubtitle}</EllipsisText>
          </span>
        </Flex>
        {/* Ending the session is the one action that changes the device for others, so it is spelled out */}
        <Button
          appearance={onReturnToTab ? 'neutral' : 'negative'}
          aria-label={onReturnToTab ? t('Return to tab') : t('Stop Using')}
          className={styles.endButton}
          mode='secondary'
          size='s'
          title={onReturnToTab ? t('Return to tab') : t('Stop Using')}
          before={
            onReturnToTab ? (
              <Icon24PictureInPictureOut16x9Outline height={20} width={20} />
            ) : (
              <Icon20CancelCircleOutline />
            )
          }
          onClick={onReturnToTab || (() => setIsConfirmationOpen(true))}
        >
          <span className={styles.endLabel}>{onReturnToTab ? t('Return to tab') : t('Stop Using')}</span>
        </Button>
      </div>
      <ButtonGroup
        align='center'
        className={cn(styles.tools, glassClassName({ pill: true }))}
        gap='none'
        mode='horizontal'
      >
        {!onReturnToTab && (
          <Button
            appearance='neutral'
            aria-label={t('Picture-in-picture')}
            aria-pressed={isPictureInPictureOpen}
            before={<Icon24PictureInPicture16x9Outline />}
            className={styles.topButton}
            disabled={!isPictureInPictureSupported || device?.platform === 'Tizen'}
            mode='tertiary'
            title={
              isPictureInPictureSupported
                ? t('Picture-in-picture')
                : t('Interactive picture-in-picture is not supported in this browser')
            }
            onClick={onPictureInPicture}
          />
        )}
        <Button
          appearance='neutral'
          before={<Icon24VerticalRectangle9x16Outline />}
          borderRadiusMode='inherit'
          className={styles.topButton}
          disabled={!deviceScreenStore.isScreenRotated}
          mode='tertiary'
          title={`${t('Portrait')} (${currentRotation})`}
          onClick={() => deviceControlStore.tryToRotate('portrait')}
        />
        <Button
          appearance='neutral'
          before={<Icon24VerticalRectangle9x16Outline />}
          borderRadiusMode='inherit'
          className={cn(styles.topButton, styles.landscape)}
          disabled={deviceScreenStore.isScreenRotated}
          mode='tertiary'
          title={`${t('Landscape')} (${currentRotation})`}
          onClick={() => deviceControlStore.tryToRotate('landscape')}
        />
        <ConditionalRender conditions={[device?.platform === 'Android']}>
          <ScreenQualitySelector useNativeSlider={Boolean(onReturnToTab)} />
          <DeviceAudioControl
            className={styles.topButton}
            enabled={deviceBySerialStore.session.ready}
            url={device?.display?.url}
          />
        </ConditionalRender>
        <ConditionalRender conditions={[!onReturnToTab]}>
          <DeviceAdminLink className={styles.topButton} serial={device?.serial || ''} inTopBar />
        </ConditionalRender>
      </ButtonGroup>
      <WarningModal
        description={t('Are you sure? Device will be cleaned')}
        isOpen={isConfirmationOpen}
        title={t('Warning')}
        onClose={() => setIsConfirmationOpen(false)}
        onOk={async () => {
          if (!device?.serial) return

          if (!(await deviceDisconnection.stopUsingDevice(device.serial))) {
            setIsConfirmationOpen(false)

            return
          }

          navigate(getMainRoute(), { replace: true })
        }}
      />
    </div>
  )
})
