import { t } from 'i18next'
import { inject, injectable } from 'inversify'
import { makeAutoObservable, runInAction } from 'mobx'

import { CONTAINER_IDS } from '@/config/inversify/container-ids'
import { deviceConnectionRequired } from '@/config/inversify/decorators'

import { DeviceControlStore } from './device-control-store'

import type { InitializeTransactionReturn } from '@/services/core/transaction-service/types'

export type ShellEntry = {
  id: number
  cwd: string
  command: string
  output: string
  status: 'running' | 'done' | 'error' | 'aborted'
}

const HISTORY_KEY = 'shellCommandHistory'
const HISTORY_LIMIT = 100
const CWD_MARKER = '__REHUB_CWD__'
const INTERRUPTED = 'Interrupted'

/** Single quotes for sh: the only character to escape inside them is the quote itself */
// An apostrophe; written as a code so the linter and the formatter agree on its quotes
const QUOTE = String.fromCharCode(39)
const quote = (value: string): string => `${QUOTE}${value.replaceAll(QUOTE, `${QUOTE}\\${QUOTE}${QUOTE}`)}${QUOTE}`

const readHistory = (): string[] => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]')

    return Array.isArray(stored) ? stored.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

/**
 * A terminal on top of one-shot shell commands: every command runs in a fresh shell, so the store keeps
 * the working directory itself and replays it, keeps a scrollback and a command history like a terminal does
 */
@injectable()
@deviceConnectionRequired()
export class ShellControlStore {
  command = ''
  cwd = '/'
  entries: ShellEntry[] = []
  history: string[] = readHistory()

  private historyIndex: number | null = null
  private draft = ''
  private nextId = 1
  private running: InitializeTransactionReturn | null = null

  constructor(@inject(CONTAINER_IDS.deviceControlStore) private deviceControlStore: DeviceControlStore) {
    makeAutoObservable<ShellControlStore, 'running'>(this, { running: false })
  }

  get isRunning(): boolean {
    return this.entries.some((entry) => entry.status === 'running')
  }

  setCommand(command: string): void {
    this.command = command
    this.historyIndex = null
  }

  /** Clears the screen, as Ctrl+L or `clear` do; the history stays */
  clear(): void {
    this.entries = []
  }

  /** Steps through earlier commands, as the arrow keys do; past the newest one the typed draft comes back */
  historyStep(direction: -1 | 1): void {
    if (!this.history.length) return

    if (this.historyIndex === null) {
      if (direction === 1) return

      this.draft = this.command
      this.historyIndex = this.history.length
    }

    const index = Math.min(Math.max(this.historyIndex + direction, 0), this.history.length)

    this.historyIndex = index === this.history.length ? null : index
    this.command = this.historyIndex === null ? this.draft : this.history[index]
  }

  /** Stops the running command, as Ctrl+C does */
  interrupt(): void {
    if (this.running) {
      this.running.abort(INTERRUPTED)

      return
    }

    // Ctrl+C on an empty prompt drops what was typed, on a new line
    this.entries.push({ id: this.nextId++, cwd: this.cwd, command: this.command, output: '^C', status: 'aborted' })
    this.command = ''
  }

  async runShellCommand(): Promise<void> {
    const command = this.command.trim()

    this.command = ''
    this.historyIndex = null

    if (!command) {
      this.entries.push({ id: this.nextId++, cwd: this.cwd, command: '', output: '', status: 'done' })

      return
    }

    this.remember(command)

    if (command === 'clear') {
      this.clear()

      return
    }

    const entry: ShellEntry = { id: this.nextId++, cwd: this.cwd, command, output: '', status: 'running' }
    this.entries.push(entry)
    const index = this.entries.length - 1

    // The working directory is replayed before the command and read back after it, so `cd` works across commands
    const script = `cd ${quote(this.cwd)} 2>/dev/null; ${command}; echo; echo ${CWD_MARKER}$(pwd)`

    try {
      const transaction = await this.deviceControlStore.shell(script)
      const chunks: string[] = []

      this.running = transaction

      transaction.subscribeToProgress((_, result, seq) => {
        chunks[seq] = typeof result === 'string' ? result : ''

        runInAction(() => {
          this.entries[index].output = this.stripMarker(chunks.join(''))
        })
      })

      await transaction.donePromise

      const output = chunks.join('')
      const cwd = new RegExp(`${CWD_MARKER}(.*)`).exec(output)?.[1]?.trim()

      runInAction(() => {
        if (cwd) this.cwd = cwd

        this.entries[index].output = this.stripMarker(output)
        this.entries[index].status = 'done'
      })
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined
      const aborted = cause === INTERRUPTED
      const reason = typeof cause === 'string' && cause ? cause : t('Error while getting data')

      runInAction(() => {
        const output = this.stripMarker(this.entries[index].output)

        this.entries[index].status = aborted ? 'aborted' : 'error'
        this.entries[index].output = aborted ? `${output}^C` : `${output}${output ? '\n' : ''}${reason}`
      })
    } finally {
      this.running = null
    }
  }

  private stripMarker(output: string): string {
    const markerAt = output.indexOf(CWD_MARKER)
    const text = markerAt === -1 ? output : output.slice(0, markerAt)

    // The `echo` before the marker ends the output with a newline that is not the command's
    return text.replace(/\n?\n$/, '\n').replace(/^\n$/, '')
  }

  private remember(command: string): void {
    if (this.history.at(-1) !== command) this.history.push(command)

    this.history = this.history.slice(-HISTORY_LIMIT)

    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(this.history))
    } catch {
      // A full storage only costs the history after a reload
    }
  }
}
