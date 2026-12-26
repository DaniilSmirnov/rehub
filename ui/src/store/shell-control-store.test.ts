import 'reflect-metadata'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/store/device-control-store', () => ({ ['DeviceControlStore']: class {} }))

import { ShellControlStore } from './shell-control-store'

/** A shell that answers each command with the output the test gives for it */
const fakeShell = (answer: (script: string) => string | Error | null) => {
  const scripts: string[] = []
  const shell = vi.fn(async (script: string) => {
    scripts.push(script)
    let progress: ((p: number, data: string, seq: number) => void) | null = null
    let reject: (error: Error) => void = () => {}

    const donePromise = new Promise((resolve, fail) => {
      reject = fail
      // Later than the store's subscription, as the device's answer is
      setTimeout(() => {
        const result = answer(script)

        if (result === null) return

        if (result instanceof Error) {
          fail(result)

          return
        }

        progress?.(100, result, 0)
        resolve({ source: '', data: '', content: null })
      })
    })

    return {
      donePromise,
      subscribeToProgress: (fn: typeof progress) => {
        progress = fn

        return () => {}
      },
      abort: (reason: string) => reject(new Error('Transaction aborted', { cause: reason })),
    }
  })

  return { shell, scripts }
}

const setup = (answer: (script: string) => string | Error | null) => {
  const { shell, scripts } = fakeShell(answer)
  const store = new ShellControlStore({ shell } as never)

  return { store, scripts }
}

// An apostrophe, which the linter and the formatter would quote differently
const Q = String.fromCharCode(39)

beforeEach(() => localStorage.clear())

describe('ShellControlStore', () => {
  it('runs a command and shows its output without the working directory marker', async () => {
    const { store } = setup(() => 'hello\n\n__REHUB_CWD__/\n')

    store.setCommand('echo hello')
    await store.runShellCommand()

    expect(store.entries).toHaveLength(1)
    expect(store.entries[0]).toMatchObject({ command: 'echo hello', output: 'hello\n', status: 'done', cwd: '/' })
  })

  it('keeps the working directory between commands', async () => {
    const { store, scripts } = setup((script) =>
      script.includes('cd /sdcard;') ? '\n__REHUB_CWD__/sdcard\n' : 'a.txt\n\n__REHUB_CWD__/sdcard\n'
    )

    store.setCommand('cd /sdcard')
    await store.runShellCommand()
    store.setCommand('ls')
    await store.runShellCommand()

    expect(store.cwd).toBe('/sdcard')
    expect(scripts[1]).toMatch(/^cd '\/sdcard' 2>\/dev\/null; ls;/)
    expect(store.entries[1].cwd).toBe('/sdcard')
  })

  it('quotes a working directory with an apostrophe', async () => {
    const { store, scripts } = setup(() => `\n__REHUB_CWD__/sdcard/it${Q}s\n`)

    store.setCommand(`cd "it${Q}s"`)
    await store.runShellCommand()
    store.setCommand('pwd')
    await store.runShellCommand()

    expect(scripts[1]).toContain(`cd ${Q}/sdcard/it${Q}\\${Q}${Q}s${Q}`)
  })

  it('steps through the history and brings back the draft', async () => {
    const { store } = setup(() => '\n__REHUB_CWD__/\n')

    for (const command of ['ls', 'pwd']) {
      store.setCommand(command)
      await store.runShellCommand()
    }

    store.setCommand('dra')
    store.historyStep(-1)
    expect(store.command).toBe('pwd')
    store.historyStep(-1)
    expect(store.command).toBe('ls')
    store.historyStep(-1)
    expect(store.command).toBe('ls')
    store.historyStep(1)
    store.historyStep(1)
    expect(store.command).toBe('dra')
    expect(JSON.parse(localStorage.getItem('shellCommandHistory') || '[]')).toEqual(['ls', 'pwd'])
  })

  it('clears the screen on `clear` without running it on the device', async () => {
    const { store, scripts } = setup(() => 'x\n\n__REHUB_CWD__/\n')

    store.setCommand('ls')
    await store.runShellCommand()
    store.setCommand('clear')
    await store.runShellCommand()

    expect(store.entries).toHaveLength(0)
    expect(scripts).toHaveLength(1)
  })

  it('shows the device error in the output', async () => {
    const { store } = setup(() => new Error('Failed to complete transaction', { cause: 'sh: foo: not found' }))

    store.setCommand('foo')
    await store.runShellCommand()

    expect(store.entries[0]).toMatchObject({ status: 'error', output: 'sh: foo: not found' })
  })

  it('interrupts a running command', async () => {
    const { store } = setup(() => null)

    store.setCommand('sleep 5')
    const run = store.runShellCommand()

    await Promise.resolve()
    store.interrupt()
    await run

    expect(store.entries[0].status).toBe('aborted')
    expect(store.entries[0].output).toBe('^C')
  })
})
