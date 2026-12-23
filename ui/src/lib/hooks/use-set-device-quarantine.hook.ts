import { useMutation } from '@tanstack/react-query'

import { setDeviceQuarantine } from '@/api/openstf-api'

import { queries } from '@/config/queries/query-key-store'
import { queryClient } from '@/config/queries/query-client'

import type { AxiosError } from 'axios'
import type { UseMutationResult } from '@tanstack/react-query'
import type { UnexpectedErrorResponse } from '@/generated/types'

type SetDeviceQuarantineArgs = { serial: string; quarantined: boolean }

export const useSetDeviceQuarantine = (): UseMutationResult<
  boolean,
  AxiosError<UnexpectedErrorResponse>,
  SetDeviceQuarantineArgs
> =>
  useMutation({
    mutationFn: (data) => setDeviceQuarantine(data),
    onError: (error) => console.error(error),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queries.devices.settings.queryKey })
    },
  })
