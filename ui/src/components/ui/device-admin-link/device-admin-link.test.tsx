import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'

const state = vi.hoisted(() => ({ isAdmin: true }))
vi.mock('inversify-react', () => ({ useInjection: () => state }))
vi.mock('@/config/inversify/container-ids', () => ({ ['CONTAINER_IDS']: { currentUserProfileStore: 'profile' } }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@vkontakte/vkui', () => ({ ['Button']: () => <button type='button' /> }))

import { DeviceAdminLink } from './device-admin-link'

const renderLink = (inTopBar = false) =>
  render(
    <MemoryRouter>
      <DeviceAdminLink inTopBar={inTopBar} serial='127.0.0.1:5555' />
    </MemoryRouter>
  )

describe('DeviceAdminLink', () => {
  it('links an admin to the device in the admin settings', () => {
    state.isAdmin = true
    renderLink()

    const link = screen.getByRole('link', { name: 'Device administration' })

    expect(link.getAttribute('href')).toBe('/settings/devices?serial=127.0.0.1%3A5555')
    expect(link.getAttribute('target')).toBeNull()
  })

  it('opens in a new tab from the device page so the session is kept', () => {
    state.isAdmin = true
    renderLink(true)

    expect(screen.getByRole('link', { name: 'Device administration' }).getAttribute('target')).toBe('_blank')
  })

  it('is hidden from a user who is not an admin', () => {
    state.isAdmin = false
    renderLink()

    expect(screen.queryByRole('link')).toBeNull()
  })
})
