import { useEffect, useMemo, useState } from 'react'
import { Button } from '@vkontakte/vkui'
import { Icon24MuteOutline, Icon24VolumeOutline } from '@vkontakte/icons'
import { useTranslation } from 'react-i18next'

import { DeviceAudio } from '@/services/device-audio/device-audio'

import { authStore } from '@/store/auth-store'

import type { AudioStatus } from '@/services/device-audio/device-audio'

interface DeviceAudioControlProps {
  url?: string
  enabled: boolean
  className?: string
}

export const DeviceAudioControl = ({ url, enabled, className }: DeviceAudioControlProps) => {
  const { t } = useTranslation()
  const [status, setStatus] = useState<AudioStatus>('off')
  const audio = useMemo(() => new DeviceAudio(setStatus), [])
  const active = status === 'connecting' || status === 'playing'
  const label =
    status === 'error' ? t('Device audio unavailable') : active ? t('Mute device audio') : t('Listen to device')

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') audio.stop()
    }

    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      audio.stop()
    }
  }, [audio, url, enabled])

  return (
    <Button
      appearance='neutral'
      aria-label={label}
      aria-pressed={active}
      before={active ? <Icon24VolumeOutline /> : <Icon24MuteOutline />}
      className={className}
      disabled={!url || !enabled}
      loading={status === 'connecting'}
      mode='tertiary'
      title={label}
      onClick={() => {
        if (active) {
          audio.stop()
        } else if (url && authStore.jwt) {
          audio.start(url, authStore.jwt)
        }
      }}
    >
      {status === 'error' ? label : undefined}
    </Button>
  )
}
