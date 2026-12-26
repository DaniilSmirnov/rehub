import { Switch } from '@vkontakte/vkui'
import { useTranslation } from 'react-i18next'
import {
  Icon24Play,
  Icon24Stop,
  Icon24Search,
  Icon24SkipBack,
  Icon24SkipNext,
  Icon28VolumeAlt,
  Icon24LogoGoogle,
  Icon24SunOutline,
  Icon24SkipForward,
  Icon20MoonOutline,
  Icon24TextOutline,
  Icon28MuteOutline,
  Icon28TextOutline,
  Icon24OnOffOutline,
  Icon24SkipPrevious,
  Icon24CameraOutline,
  Icon20TextTtOutline,
  Icon16UnlockOutline,
  Icon28VolumeOutline,
  Icon28SettingsOutline,
  Icon24PictureOutline,
  Icon20PlaneOutline,
  Icon16WifiOutline,
  Icon24BluetoothOutline,
  Icon24PaletteOutline,
  Icon20ServicesOutline,
  Icon20ChevronRight,
} from '@vkontakte/icons'
import { observer } from 'mobx-react-lite'
import { useInjection } from 'inversify-react'
import { useMutation } from '@tanstack/react-query'

import { ContentCard } from '@/components/lib/content-card'

import { downloadFile } from '@/api/openstf'

import { saveFile } from '@/lib/utils/save-file.util'
import { globalToast } from '@/store/global-toast'
import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import { ButtonControl } from './button-control'
import { ScreenRecordingControl } from './screen-recording-control'
import { RadioSwitch } from './radio-switch'
import { ControlRow, SegmentedButtons } from './control-row'

import styles from './device-buttons-control.module.css'

export const DeviceButtonsControl = observer(({ className }: { className?: string }) => {
  const { t } = useTranslation()

  const deviceControlStore = useInjection(CONTAINER_IDS.deviceControlStore)
  const deviceBySerialStore = useInjection(CONTAINER_IDS.deviceBySerialStore)
  const { data: device } = deviceBySerialStore.deviceQueryResult()
  const isAndroid = device?.platform === 'Android'
  const airplaneMutation = useMutation({
    mutationFn: async ({ enabled }: { enabled: boolean }) => {
      const tr = await deviceControlStore.setAirplaneMode(enabled)
      await tr.donePromise
    },
  })

  const screenshotMutation = useMutation({
    mutationFn: async () => {
      const tr = await deviceControlStore.screenCapture()
      const { content } = await tr.donePromise

      if (!content?.href) throw new Error(t('Screenshot failed'))

      const blob = await downloadFile(content.href)
      const extension = blob.type === 'image/jpeg' ? 'jpg' : 'png'
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')

      await saveFile(blob, `${device?.serial ?? 'device'}-${stamp}.${extension}`)
    },
    onError: (error) => {
      globalToast.setMessage(`${t('Screenshot failed')}: ${error.message}`)
    },
  })

  return (
    <ContentCard
      before={<Icon28SettingsOutline height={20} width={20} />}
      className={className}
      title={t('Device Buttons')}
    >
      <div className={styles.groups}>
        <section className={styles.group}>
          <h3 className={styles.groupTitle}>{t('Special Keys')}</h3>
          <div className={styles.buttonsContainer}>
            <ButtonControl
              appearance='negative'
              icon={<Icon24OnOffOutline />}
              tooltipText={t('Power')}
              onClick={() => {
                deviceControlStore.power()
              }}
            />
            <ButtonControl
              icon={<Icon16UnlockOutline />}
              tooltipText={t('Unlock device')}
              onClick={() => {
                deviceControlStore.unlockDevice()
              }}
            />
            <ButtonControl
              disabled={screenshotMutation.isPending}
              icon={<Icon24PictureOutline />}
              tooltipText={t('Screenshot')}
              onClick={() => screenshotMutation.mutate()}
            />
            <ButtonControl
              icon={<Icon24CameraOutline />}
              tooltipText={t('Camera')}
              onClick={() => deviceControlStore.camera()}
            />
            {isAndroid && (
              <ButtonControl
                icon={<Icon28TextOutline />}
                tooltipText={t('Switch Charset')}
                onClick={() => deviceControlStore.switchCharset()}
              />
            )}
            <ButtonControl
              icon={<Icon24Search />}
              tooltipText={t('Search')}
              onClick={() => deviceControlStore.search()}
            />
          </div>
        </section>

        <section className={styles.group}>
          <h3 className={styles.groupTitle}>{t('Media')}</h3>
          <div className={styles.list}>
            <ControlRow
              icon={<Icon28VolumeOutline height={18} width={18} />}
              label={t('Volume')}
              tint='var(--ds-color-indigo)'
            >
              <SegmentedButtons
                label={t('Volume')}
                segments={[
                  {
                    key: 'mute',
                    label: t('Mute'),
                    content: <Icon28MuteOutline height={18} width={18} />,
                    onClick: () => deviceControlStore.mute(),
                  },
                  {
                    key: 'down',
                    label: t('Volume Down'),
                    content: <Icon28VolumeOutline height={18} width={18} />,
                    onClick: () => deviceControlStore.volumeDown(),
                  },
                  {
                    key: 'up',
                    label: t('Volume Up'),
                    content: <Icon28VolumeAlt height={18} width={18} />,
                    onClick: () => deviceControlStore.volumeUp(),
                  },
                ]}
              />
            </ControlRow>
            {isAndroid && (
              <>
                <ControlRow
                  icon={<Icon24Play height={18} width={18} />}
                  label={t('Media')}
                  tint='var(--ds-color-purple)'
                >
                  <SegmentedButtons
                    label={t('Media')}
                    segments={[
                      {
                        key: 'rewind',
                        label: t('Rewind'),
                        content: <Icon24SkipPrevious height={18} width={18} />,
                        onClick: () => deviceControlStore.mediaRewind(),
                      },
                      {
                        key: 'previous',
                        label: t('Previous'),
                        content: <Icon24SkipBack height={18} width={18} />,
                        onClick: () => deviceControlStore.mediaPrevious(),
                      },
                      {
                        key: 'play',
                        label: t('Play/Pause'),
                        content: <Icon24Play height={18} width={18} />,
                        onClick: () => deviceControlStore.mediaPlayPause(),
                      },
                      {
                        key: 'stop',
                        label: t('Stop'),
                        content: <Icon24Stop height={18} width={18} />,
                        onClick: () => deviceControlStore.mediaStop(),
                      },
                      {
                        key: 'next',
                        label: t('Next'),
                        content: <Icon24SkipForward height={18} width={18} />,
                        onClick: () => deviceControlStore.mediaNext(),
                      },
                      {
                        key: 'forward',
                        label: t('Fast Forward'),
                        content: <Icon24SkipNext height={18} width={18} />,
                        onClick: () => deviceControlStore.mediaFastForward(),
                      },
                    ]}
                  />
                </ControlRow>
                <ScreenRecordingControl />
              </>
            )}
          </div>
        </section>

        {isAndroid && (
          <>
            <section className={styles.group}>
              <h3 className={styles.groupTitle}>{t('Connections')}</h3>
              <div className={styles.list}>
                <ControlRow
                  icon={<Icon20PlaneOutline height={18} width={18} />}
                  label={t('Airplane Mode')}
                  tint='var(--ds-color-warning)'
                >
                  <Switch
                    aria-label={t('Airplane Mode')}
                    checked={device?.airplaneMode}
                    disabled={airplaneMutation.isPending}
                    onChange={(event) => {
                      airplaneMutation.mutate({ enabled: event.target.checked })
                    }}
                  />
                </ControlRow>
                <RadioSwitch icon={<Icon16WifiOutline height={18} width={18} />} label={t('WiFi')} radio='wifi' />
                <RadioSwitch
                  icon={<Icon24BluetoothOutline height={18} width={18} />}
                  label={t('Bluetooth')}
                  radio='bluetooth'
                />
              </div>
            </section>

            <section className={styles.group}>
              <h3 className={styles.groupTitle}>{t('System')}</h3>
              <div className={styles.list}>
                <ControlRow
                  icon={<Icon24PaletteOutline height={18} width={18} />}
                  label={t('Theme')}
                  tint='var(--ds-color-info)'
                >
                  <SegmentedButtons
                    label={t('Theme')}
                    segments={[
                      {
                        key: 'light',
                        label: t('Set Light Theme'),
                        content: <Icon24SunOutline height={18} width={18} />,
                        onClick: () => deviceControlStore.setLightTheme(),
                      },
                      {
                        key: 'dark',
                        label: t('Set Dark Theme'),
                        content: <Icon20MoonOutline height={18} width={18} />,
                        onClick: () => deviceControlStore.setDarkTheme(),
                      },
                    ]}
                  />
                </ControlRow>
                <ControlRow
                  icon={<Icon24TextOutline height={18} width={18} />}
                  label={t('Font size')}
                  tint='var(--ds-color-accent)'
                >
                  <SegmentedButtons
                    label={t('Font size')}
                    segments={[
                      {
                        key: 'small',
                        label: t('Small'),
                        content: <Icon24TextOutline height={13} width={13} />,
                        onClick: () => deviceControlStore.changeToSmallFont(),
                      },
                      {
                        key: 'normal',
                        label: t('Normal'),
                        content: <Icon24TextOutline height={16} width={16} />,
                        onClick: () => deviceControlStore.changeToNormalFont(),
                      },
                      {
                        key: 'big',
                        label: t('Big'),
                        content: <Icon24TextOutline height={20} width={20} />,
                        onClick: () => deviceControlStore.changeToBigFont(),
                      },
                    ]}
                  />
                </ControlRow>
                <ControlRow
                  icon={<Icon20ServicesOutline height={18} width={18} />}
                  label='DKA'
                  tint='var(--ds-color-positive)'
                >
                  <SegmentedButtons
                    label='DKA'
                    segments={[
                      {
                        key: 'on',
                        label: `${t('Enable')} DKA`,
                        content: t('Enable'),
                        onClick: () => deviceControlStore.enableDKA(),
                      },
                      {
                        key: 'off',
                        label: `${t('Disable')} DKA`,
                        content: t('Disable'),
                        appearance: 'negative',
                        onClick: () => deviceControlStore.disableDKA(),
                      },
                    ]}
                  />
                </ControlRow>
                <ControlRow
                  icon={<Icon24LogoGoogle height={18} width={18} />}
                  label='Google Services'
                  tint='var(--ds-color-accent)'
                >
                  <SegmentedButtons
                    label='Google Services'
                    segments={[
                      {
                        key: 'on',
                        label: `${t('Enable')} Google Services`,
                        content: t('Enable'),
                        onClick: () => deviceControlStore.enableGoogleServices(),
                      },
                      {
                        key: 'off',
                        label: `${t('Disable')} Google Services`,
                        content: t('Disable'),
                        appearance: 'negative',
                        onClick: () => deviceControlStore.disableGoogleServices(),
                      },
                    ]}
                  />
                </ControlRow>
                <ControlRow
                  icon={<Icon20TextTtOutline height={18} width={18} />}
                  label={t('Change language')}
                  tint='var(--ds-color-purple)'
                  onClick={() => deviceControlStore.openLanguageChange()}
                >
                  <Icon20ChevronRight className={styles.chevron} />
                </ControlRow>
              </div>
            </section>
          </>
        )}
      </div>
    </ContentCard>
  )
})
