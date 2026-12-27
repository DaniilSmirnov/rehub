import cn from 'classnames'
import { useEffect, useRef } from 'react'
import { observer } from 'mobx-react-lite'
import { useInjection } from 'inversify-react'
import { useTranslation } from 'react-i18next'
import { Icon20ChevronRightOutline, Icon20DeleteOutline } from '@vkontakte/icons'

import { ContentCard } from '@/components/lib/content-card'

import { CONTAINER_IDS } from '@/config/inversify/container-ids'

import styles from './shell-control.module.css'

import type { KeyboardEvent, MouseEvent } from 'react'

// The user part of the prompt, as in `user@host`: commands run as the shell user of adb
const PROMPT_USER = 'shell'

const Prompt = ({ cwd }: { cwd: string }) => (
  <span aria-hidden='true' className={styles.prompt}>
    <span className={styles.promptUser}>{PROMPT_USER}</span>:<span className={styles.promptCwd}>{cwd}</span>$
  </span>
)

/** The device shell as a terminal: a scrollback of commands and their output, a prompt, history and Ctrl keys */
export const ShellControl = observer(({ className }: { className?: string }) => {
  const { t } = useTranslation()
  const screenRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const shellControlStore = useInjection(CONTAINER_IDS.shellControlStore)
  const { entries, cwd, command, isRunning } = shellControlStore
  const lastOutput = entries.at(-1)?.output

  // Follow the output, as a terminal does
  useEffect(() => {
    screenRef.current?.scrollTo({ top: screenRef.current.scrollHeight })
  }, [entries.length, lastOutput, isRunning])

  // Back to the prompt once a command ends
  useEffect(() => {
    if (!isRunning && entries.length) inputRef.current?.focus({ preventScroll: true })
  }, [isRunning])

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const hasSelection = !!window.getSelection()?.toString()

    if (event.key === 'Enter') {
      event.preventDefault()
      void shellControlStore.runShellCommand()
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      shellControlStore.historyStep(event.key === 'ArrowUp' ? -1 : 1)
    } else if (event.ctrlKey && event.key.toLowerCase() === 'l') {
      event.preventDefault()
      shellControlStore.clear()
    } else if (event.ctrlKey && event.key.toLowerCase() === 'c' && !hasSelection) {
      // Ctrl+C copies a selection; without one it interrupts, as in a terminal
      event.preventDefault()
      shellControlStore.interrupt()
    }
  }

  // A click anywhere on the screen puts the cursor at the prompt, unless it selected text to copy
  const onScreenClick = (event: MouseEvent<HTMLDivElement>) => {
    if (window.getSelection()?.toString()) return

    if ((event.target as HTMLElement).closest('a, button')) return

    inputRef.current?.focus({ preventScroll: true })
  }

  return (
    <ContentCard
      afterButtonIcon={<Icon20DeleteOutline />}
      afterTooltipText={`${t('Clear')} (Ctrl+L)`}
      before={<Icon20ChevronRightOutline />}
      className={className}
      helpTooltipText={t('Executes remote shell commands')}
      title={t('Shell')}
      onAfterButtonClick={() => shellControlStore.clear()}
    >
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div ref={screenRef} className={styles.terminal} onClick={onScreenClick}>
        <div aria-live='polite' className={styles.scrollback} role='log'>
          {entries.map((entry) => (
            <div key={entry.id} className={styles.entry}>
              <div className={styles.line}>
                <Prompt cwd={entry.cwd} />
                <span className={styles.command}>{entry.command}</span>
              </div>
              {entry.output && (
                <pre
                  className={cn(styles.output, {
                    [styles.outputError]: entry.status === 'error',
                    [styles.outputMuted]: entry.status === 'aborted',
                  })}
                >
                  {entry.output}
                </pre>
              )}
            </div>
          ))}
        </div>
        {isRunning ? (
          <span aria-label={t('Running')} className={styles.cursor} />
        ) : (
          <label className={styles.line}>
            <Prompt cwd={cwd} />
            <input
              ref={inputRef}
              aria-label={t('Type a command')}
              autoCapitalize='off'
              autoComplete='off'
              autoCorrect='off'
              className={styles.input}
              placeholder={entries.length ? undefined : t('Type a command')}
              spellCheck={false}
              value={command}
              onChange={(event) => shellControlStore.setCommand(event.target.value)}
              onKeyDown={onKeyDown}
            />
          </label>
        )}
      </div>
      <p className={styles.hint}>{t('Shell hint')}</p>
    </ContentCard>
  )
})
