import { Outlet, useMatch } from 'react-router'
import cn from 'classnames'
import { observer } from 'mobx-react-lite'
import { skipToken, useQuery } from '@tanstack/react-query'

import { AppSidebar } from '@/components/ui/app-sidebar'
import { AlertMarquee } from '@/components/ui/alert-marquee'

import { silentDeviceQueryKey } from '@/services/device-session'

import type { SilentDevice } from '@/generated/types'

/*
 * A silent device may ask for its control page without the site header, e.g. to embed it in an iframe.
 * The header stays hidden until the device is described, so an embedded page never flashes it.
 */
const useHideHeader = (): boolean => {
  const match = useMatch('/silent-control/:provider/:serial/*')
  const { provider = '', serial = '' } = match?.params ?? {}
  // Observes the query of the page's DeviceSession without fetching it. skipToken, unlike enabled: false,
  // tells TanStack Query there is deliberately no queryFn here, so it does not log an error on every page
  const { data, isError } = useQuery<SilentDevice>({
    queryKey: silentDeviceQueryKey(provider, serial),
    queryFn: skipToken,
  })

  if (!match || isError) return false

  return data?.hideHeader ?? true
}

export const MainLayout = observer(() => {
  const hideHeader = useHideHeader()

  // Keep the tree shape stable: remounting the outlet would restart the device session
  return (
    <>
      {!hideHeader && <AppSidebar />}
      <main className={cn('pageWrapper', { headless: hideHeader })}>
        {!hideHeader && <AlertMarquee />}
        <Outlet />
      </main>
    </>
  )
})
