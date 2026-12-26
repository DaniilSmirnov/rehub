import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const state = vi.hoisted(() => ({ isAdmin: true, get: vi.fn(), post: vi.fn() }))
vi.mock('@/api/openstf-api/openstf-api-client', () => ({ openstfApiClient: { get: state.get, post: state.post } }))
vi.mock('inversify-react', () => ({ useInjection: () => state }))
vi.mock('@/config/inversify/container-ids', () => ({ ['CONTAINER_IDS']: { currentUserProfileStore: 'profile' } }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@vkontakte/vkui', () => ({
  ['Button']: ({ children, disabled, onClick, ...props }: ComponentProps<'button'>) => (
    <button aria-label={props['aria-label']} disabled={disabled} type='button' onClick={onClick}>
      {children}
    </button>
  ),
  ['Spinner']: () => <span />,
  ['Popover']: ({
    children,
    content,
    shown,
    onShownChange,
  }: {
    children?: ReactNode
    content?: ReactNode
    shown: boolean
    onShownChange: (shown: boolean) => void
  }) => (
    <div>
      <div role='button' tabIndex={0} onClick={() => onShownChange(!shown)} onKeyDown={() => onShownChange(!shown)}>
        {children}
      </div>
      {shown && content}
    </div>
  ),
}))
import { DeviceDiagnosticsButton } from './device-diagnostics'

import type { ComponentProps, ReactNode } from 'react'

const diagnostic = {
  serial: 'usb',
  reason: 'offline',
  status: 'waiting',
  nextRetryAt: 1800000000000,
  canRetry: true,
  retryBlockedReason: null,
  inProgress: false,
  history: [{ at: 1790000000000, status: 'waiting', detail: 'ADB transport is offline' }],
}
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <DeviceDiagnosticsButton serial='usb' />
    </QueryClientProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Device diagnostics' }))
}

beforeEach(() => {
  state.isAdmin = true
  state.get.mockReset().mockResolvedValue({ data: { diagnostics: diagnostic } })
  state.post.mockReset().mockResolvedValue({ data: { success: true } })
})
describe('device diagnostics panel', () => {
  it('loads cause, status and history and submits a reconnect request', async () => {
    show()
    await screen.findByText('Waiting for recovery', { selector: 'dd' })
    expect(screen.getAllByText('ADB transport is offline')).toHaveLength(2)
    expect(screen.getByText('Next recovery attempt')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry connection' }))
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/devices/usb/reconnect'))
    expect(await screen.findByText('Recovery requested')).toBeInTheDocument()
  })
  it('shows iOS WebDriverAgent failures in the shared diagnostics panel', async () => {
    state.get.mockResolvedValue({
      data: {
        diagnostics: {
          ...diagnostic,
          reason: 'ios_worker_error',
          history: [{ at: 1790000000000, status: 'waiting', detail: 'WDA signing failed' }],
        },
      },
    })
    show()
    expect(await screen.findByText('iOS worker or WebDriverAgent failed')).toBeInTheDocument()
    expect(screen.getByText('WDA signing failed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry connection' })).toBeEnabled()
  })
  it('hides the diagnostics button from ordinary users', () => {
    state.isAdmin = false
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DeviceDiagnosticsButton serial='usb' />
      </QueryClientProvider>
    )
    expect(screen.queryByRole('button', { name: 'Device diagnostics' })).not.toBeInTheDocument()
    expect(state.get).not.toHaveBeenCalled()
  })
  it('shows why a reconnect is blocked', async () => {
    state.get.mockResolvedValue({
      data: { diagnostics: { ...diagnostic, canRetry: false, retryBlockedReason: 'Device is in use' } },
    })
    show()
    expect(await screen.findByText('Device is in use')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry connection' })).toBeDisabled()
  })
  it('shows unavailable diagnostics and allows refreshing', async () => {
    state.get.mockRejectedValue({ data: { description: 'Provider is unavailable or does not support diagnostics' } })
    show()
    expect(await screen.findByRole('alert')).toHaveTextContent('Provider is unavailable')
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Retry connection' })).not.toBeInTheDocument()
  })
})
