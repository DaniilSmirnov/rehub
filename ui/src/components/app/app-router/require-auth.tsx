import { Outlet } from 'react-router'
import { observer } from 'mobx-react-lite'
import { useEffect, useState } from 'react'

import { ConditionalRender } from '@/components/lib/conditional-render'

import { connectWithBackoff } from '@/api/socket'

import { authStore } from '@/store/auth-store'
import { tokenFromUrl, urlWithoutToken } from '@/lib/utils/url-token.util'

import { getAuthRoute } from '@/constants/route-paths'

export const RequireAuth = observer(() => {
  // A token in the URL wins over a stored one: a page embedding DeviceHub in an iframe passes its user's token.
  // The logins put it in the fragment (#/?jwt=), which the browser never sends to a server; ?jwt= still works
  const [urlJwt, setUrlJwt] = useState(() => tokenFromUrl(location))

  useEffect(() => {
    if (!authStore.isHydrated) return

    if (urlJwt) {
      authStore.login(urlJwt)
      window.history.replaceState({}, '', urlWithoutToken(location))
      setUrlJwt(null)

      return
    }

    if (!authStore.isAuthed) window.location.assign(`${getAuthRoute()}`)
  }, [authStore.isHydrated, authStore.isAuthed, urlJwt])

  useEffect(() => {
    if (authStore.isHydrated && authStore.isAuthed && !urlJwt) {
      connectWithBackoff()
    }
  }, [authStore.isHydrated, authStore.isAuthed, urlJwt])

  return (
    <ConditionalRender conditions={[authStore.isAuthed, !urlJwt]}>
      <Outlet />
    </ConditionalRender>
  )
})
