/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const srcDir = __dirname
const localesDir = join(__dirname, '..', 'public', 'locales')
const locales: string[] = readdirSync(localesDir)

const readLocale = (locale: string): Record<string, string> =>
  JSON.parse(readFileSync(join(localesDir, locale, 'translation.json'), 'utf-8'))

const listSources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)

    if (statSync(path).isDirectory()) return ['generated', '__mocks__'].includes(name) ? [] : listSources(path)

    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })

// Literal keys the UI translates: t('…'), <TextWithTranslation name='…' /> and table column names
const KEY_PATTERNS = [
  /\b(?:i18n\.)?t\(\s*'((?:\\'|[^'])+)'/g,
  /\b(?:i18n\.)?t\(\s*"((?:\\"|[^"])+)"/g,
  /TextWithTranslation name='([^']+)'/g,
  /columnName: '([^']+)'/g,
]

const usedKeys = [
  ...new Set(
    listSources(srcDir).flatMap((path) => {
      const source = readFileSync(path, 'utf-8')

      return KEY_PATTERNS.flatMap((pattern) =>
        [...source.matchAll(pattern)].map((match) => match[1].replace(/\\(.)/g, '$1'))
      )
    })
  ),
]

describe('translations', () => {
  it.each(locales)('%s is valid JSON', (locale) => {
    const raw = readFileSync(join(localesDir, locale, 'translation.json'), 'utf-8')

    expect(() => JSON.parse(raw)).not.toThrow()
  })

  it('finds the keys the UI uses', () => {
    expect(usedKeys.length).toBeGreaterThan(300)
  })

  it.each(locales)('%s has every key the UI uses', (locale) => {
    const translation = readLocale(locale)
    const keys = Object.keys(translation)
    // A plural key is stored as key_one, key_other and so on
    const missing = usedKeys.filter((key) => !(key in translation) && !keys.some((k) => k.startsWith(`${key}_`)))

    expect(missing).toEqual([])
  })
})
