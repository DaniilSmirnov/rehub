import { useState } from 'react'
import { useInjection } from 'inversify-react'
import { useTranslation } from 'react-i18next'
import { Button, Footnote, Input, Text } from '@vkontakte/vkui'
import { Icon20GlobeOutline } from '@vkontakte/icons'

import { ContentCard } from '@/components/lib/content-card'
import { BaseSelect } from '@/components/lib/base-select'
import { ConditionalRender } from '@/components/lib/conditional-render'

import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import styles from './environment-control.module.css'

import type { SelectOption } from '@/components/lib/base-select'
import type { DeviceEnvironmentRequest } from '@/services/core/device-control-service/types'

type NightMode = NonNullable<DeviceEnvironmentRequest['nightMode']>

const NIGHT_MODE_OPTIONS: SelectOption<NightMode>[] = [
  { name: 'Light', value: 'no' },
  { name: 'Dark', value: 'yes' },
  { name: 'Automatic', value: 'auto' },
]

// The reason a device gives for a failed change, e.g. "Location emulation needs Android API 31"
const failureText = (error: unknown): string => {
  const cause = error instanceof Error ? error.cause : undefined

  return typeof cause === 'string' && cause ? cause : ''
}

export const EnvironmentControl = ({ className }: { className?: string }) => {
  const { t } = useTranslation()
  const deviceControlStore = useInjection(CONTAINER_IDS.deviceControlStore)

  const [timezone, setTimezone] = useState('')
  const [nightMode, setNightMode] = useState<NightMode>('no')
  const [latitude, setLatitude] = useState('')
  const [longitude, setLongitude] = useState('')
  const [appPackage, setAppPackage] = useState('')
  const [appLocales, setAppLocales] = useState('')
  const [isPending, setIsPending] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  const apply = async (request: DeviceEnvironmentRequest) => {
    setIsPending(true)
    setResult(null)

    try {
      const transaction = await deviceControlStore.setEnvironment(request)

      await transaction.donePromise
      setResult({ ok: true, text: t('Applied') })
    } catch (error) {
      const reason = failureText(error)

      setResult({ ok: false, text: reason ? `${t('Failed')}: ${reason}` : t('Failed') })
    } finally {
      setIsPending(false)
    }
  }

  const hasLocation = latitude.trim() !== '' && longitude.trim() !== ''

  return (
    <ContentCard
      before={<Icon20GlobeOutline />}
      className={className}
      helpTooltipText={t('Every change is undone when you release the device')}
      title={t('Environment')}
    >
      <div className={styles.form}>
        <div className={styles.row}>
          <Text>{t('Time zone')}</Text>
          <div className={styles.controls}>
            <Input
              className={styles.input}
              placeholder='Europe/Moscow'
              value={timezone}
              onChange={(event) => setTimezone(event.target.value)}
            />
            <Button
              disabled={isPending || !timezone.trim()}
              mode='secondary'
              size='m'
              onClick={() => apply({ timezone: timezone.trim() })}
            >
              {t('Set')}
            </Button>
            <Button disabled={isPending} mode='tertiary' size='m' onClick={() => apply({ timezone: 'auto' })}>
              {t('Automatic')}
            </Button>
          </div>
        </div>
        <div className={styles.row}>
          <Text>{t('Theme')}</Text>
          <div className={styles.controls}>
            <BaseSelect
              isDisabled={isPending}
              options={NIGHT_MODE_OPTIONS.map((option) => ({ ...option, name: t(option.name) }))}
              stretched={false}
              value={nightMode}
              onChange={(value) => {
                setNightMode(value as NightMode)
                apply({ nightMode: value as NightMode })
              }}
            />
          </div>
        </div>
        <div className={styles.row}>
          <Text>{t('Location')}</Text>
          <div className={styles.controls}>
            <Input
              className={styles.input}
              inputMode='decimal'
              placeholder={t('Latitude')}
              value={latitude}
              onChange={(event) => setLatitude(event.target.value)}
            />
            <Input
              className={styles.input}
              inputMode='decimal'
              placeholder={t('Longitude')}
              value={longitude}
              onChange={(event) => setLongitude(event.target.value)}
            />
            <Button
              disabled={isPending || !hasLocation}
              mode='secondary'
              size='m'
              onClick={() => apply({ latitude: Number(latitude), longitude: Number(longitude) })}
            >
              {t('Set')}
            </Button>
            <Button disabled={isPending} mode='tertiary' size='m' onClick={() => apply({ clearLocation: true })}>
              {t('Clear')}
            </Button>
          </div>
        </div>
        <div className={styles.row}>
          <Text>{t('App language')}</Text>
          <div className={styles.controls}>
            <Input
              className={styles.input}
              placeholder='com.example.app'
              value={appPackage}
              onChange={(event) => setAppPackage(event.target.value)}
            />
            <Input
              className={styles.input}
              placeholder='ru-RU'
              value={appLocales}
              onChange={(event) => setAppLocales(event.target.value)}
            />
            <Button
              disabled={isPending || !appPackage.trim()}
              mode='secondary'
              size='m'
              onClick={() => apply({ appLocalePackage: appPackage.trim(), appLocales: appLocales.trim() })}
            >
              {t('Set')}
            </Button>
          </div>
        </div>
        <Footnote className={styles.hint}>
          {t('Location needs Android 12+, app language Android 13+, theme Android 10+')}
        </Footnote>
        <ConditionalRender conditions={[!!result]}>
          <Footnote className={result?.ok ? styles.hint : styles.error}>{result?.text}</Footnote>
        </ConditionalRender>
      </div>
    </ContentCard>
  )
}
