import { debounce } from './debounce.util'

describe('debounce', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('keeps the last arguments and the caller context', () => {
    const receive = vi.fn()
    const context = {
      label: 'device',
      update: debounce(function update(this: { label: string }, serial: string, amount: number) {
        receive(this.label, serial, amount)
      }, 100),
    }

    context.update('old', 1)
    context.update('current', 2)
    expect(receive).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(receive).toHaveBeenCalledExactlyOnceWith('device', 'current', 2)
  })
})
