import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const localesDir = join(__dirname, '..', 'public', 'locales')
const locales = readdirSync(localesDir)

describe('translations', () => {
  it.each(locales)('%s is valid JSON', (locale) => {
    const raw = readFileSync(join(localesDir, locale, 'translation.json'), 'utf-8')

    expect(() => JSON.parse(raw)).not.toThrow()
  })
})
