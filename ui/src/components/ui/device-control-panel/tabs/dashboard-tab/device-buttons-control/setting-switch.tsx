import { Switch } from '@vkontakte/vkui'
import { useTranslation } from 'react-i18next'
import { observer } from 'mobx-react-lite'
import { useInjection } from 'inversify-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { globalToast } from '@/store/global-toast'
import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import { ControlRow } from './control-row'
import { DEVICE_SETTINGS } from './device-settings'

import type { ReactNode } from 'react'
import type { DeviceSettingId } from './device-settings'

type SettingSwitchProps = {
  setting: DeviceSettingId
  label: string
  icon?: ReactNode
  tint?: string
}

/**
 * A switch that shows a device setting as it is on the device: it reads the state with a shell command,
 * writes it, then reads it again, so the switch never claims a state the device did not take
 */
export const SettingSwitch = observer(({ setting, label, icon, tint }: SettingSwitchProps) => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const deviceControlStore = useInjection(CONTAINER_IDS.deviceControlStore)
  const deviceBySerialStore = useInjection(CONTAINER_IDS.deviceBySerialStore)
  const { data: device } = deviceBySerialStore.deviceQueryResult()

  const { read, parse, write } = DEVICE_SETTINGS[setting]
  const queryKey = ['device', device?.serial, 'setting', setting, read]

  const runShell = async (command: string): Promise<string> => {
    const transaction = await deviceControlStore.shell(command)
    const output: string[] = []

    transaction.subscribeToProgress((_, result, seq) => {
      output[seq] = typeof result === 'string' ? result : ''
    })

    await transaction.donePromise

    return output.join('')
  }

  const { data: isEnabled, isPending } = useQuery({
    queryKey,
    enabled: !!device?.serial,
    retry: false,
    staleTime: 30_000,
    queryFn: async () => parse(await runShell(read)),
  })

  const mutation = useMutation({
    mutationFn: (enabled: boolean) => runShell(write(enabled)),
    // Optimistic, then the device's own answer
    onMutate: (enabled) => {
      queryClient.setQueryData<boolean | null>(queryKey, enabled)
    },
    onError: (error) => {
      globalToast.setMessage(`${t('Failed to change setting')}: ${label} (${error.message})`)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  })

  // Not on this device, e.g. Google Play services on a Huawei phone
  if (isEnabled === null) return null

  return (
    <ControlRow icon={icon} label={label} tint={tint}>
      <Switch
        aria-label={label}
        checked={!!isEnabled}
        disabled={isPending || mutation.isPending}
        onChange={(event) => mutation.mutate(event.target.checked)}
      />
    </ControlRow>
  )
})
