import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon24Stop, Icon24VideoOutline } from '@vkontakte/icons'
import { Caption, Link } from '@vkontakte/vkui'
import { useInjection } from 'inversify-react'
import { useMutation } from '@tanstack/react-query'

import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import { ButtonControl } from './button-control'
import { ControlRow } from './control-row'

import styles from './device-buttons-control.module.css'

type RecordedFile = { href: string; name: string }

const ALREADY_RUNNING = 'A recording is already running'

const failureText = (error: unknown): string => {
  const cause = error instanceof Error ? error.cause : undefined

  return typeof cause === 'string' && cause ? cause : error instanceof Error ? error.message : String(error)
}

export const ScreenRecordingControl = () => {
  const { t } = useTranslation()
  const deviceControlStore = useInjection(CONTAINER_IDS.deviceControlStore)
  const [recording, setRecording] = useState(false)
  const [files, setFiles] = useState<RecordedFile[]>([])

  const start = useMutation({
    mutationFn: async () => {
      const tr = await deviceControlStore.startScreenRecording()
      await tr.donePromise
    },
    onSuccess: () => {
      setFiles([])
      setRecording(true)
    },
    onError: (error) => {
      // Recording started in another tab or before a reload: let the user stop it
      if (failureText(error) === ALREADY_RUNNING) setRecording(true)
    },
  })

  const stop = useMutation({
    mutationFn: async () => {
      const tr = await deviceControlStore.stopScreenRecording()
      const result = await tr.donePromise

      return result.content?.files ?? []
    },
    onSuccess: (recorded) => setFiles(recorded),
    onSettled: () => setRecording(false),
  })

  const error = start.error ?? stop.error

  return (
    <>
      <ControlRow
        icon={<Icon24VideoOutline height={18} width={18} />}
        label={recording ? <span className={styles.recordingHint}>{t('Recording')}</span> : t('Screen recording')}
        tint='var(--ds-color-negative)'
      >
        {recording ? (
          <ButtonControl
            appearance='negative'
            icon={<Icon24Stop />}
            tooltipText={stop.isPending ? t('Uploading the recording') : t('Stop recording')}
            onClick={() => !stop.isPending && stop.mutate()}
          />
        ) : (
          <ButtonControl
            icon={<Icon24VideoOutline />}
            tooltipText={t('Record the screen')}
            onClick={() => !start.isPending && start.mutate()}
          />
        )}
      </ControlRow>
      {error && failureText(error) !== ALREADY_RUNNING && (
        <Caption className={styles.recordingError}>{failureText(error)}</Caption>
      )}
      {files.map((file) => (
        <div key={file.href} className={styles.recordingFile}>
          <Link download={file.name} href={file.href} target='_blank'>
            {file.name}
          </Link>
        </div>
      ))}
    </>
  )
}
