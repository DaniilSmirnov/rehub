import { Switch } from '@vkontakte/vkui'
import { useTranslation } from 'react-i18next'
import { observer } from 'mobx-react-lite'
import { useInjection } from 'inversify-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { globalToast } from '@/store/global-toast'
import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import { ControlRow } from './control-row'

import type { ReactNode } from 'react'
import type { DeviceRadio } from '@/services/core/device-control-service/device-control-service'

type RadioSwitchProps = {
  radio: DeviceRadio
  label: string
  icon?: ReactNode
  tint?: string
}

/* The device does not report Wi-Fi and Bluetooth state on its own: the switch asks for it once and keeps the answer. */
export const RadioSwitch = observer(({ radio, label, icon, tint }: RadioSwitchProps) => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const deviceControlStore = useInjection(CONTAINER_IDS.deviceControlStore)
  const deviceBySerialStore = useInjection(CONTAINER_IDS.deviceBySerialStore)
  const { data: device } = deviceBySerialStore.deviceQueryResult()

  const queryKey = ['device', device?.serial, 'radio', radio]

  const { data: isEnabled, isPending } = useQuery({
    queryKey,
    enabled: !!device?.serial,
    retry: false,
    staleTime: 30_000,
    queryFn: async () => {
      const transaction = await deviceControlStore.getRadioStatus(radio)
      const { data } = await transaction.donePromise

      return data === `${radio}_enabled`
    },
  })

  const mutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      const transaction = await deviceControlStore.setRadioEnabled(radio, enabled)
      await transaction.donePromise

      return enabled
    },
    onSuccess: (enabled) => {
      queryClient.setQueryData(queryKey, enabled)
    },
    onError: (error) => {
      globalToast.setMessage(`${t('Failed to change setting')}: ${label} (${error.message})`)
    },
  })

  return (
    <ControlRow icon={icon} label={label} tint={tint}>
      <Switch
        aria-label={label}
        checked={!!isEnabled}
        disabled={isPending || mutation.isPending}
        onChange={(event) => {
          mutation.mutate(event.target.checked)
        }}
      />
    </ControlRow>
  )
})
