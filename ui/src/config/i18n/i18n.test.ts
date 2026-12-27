import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

const requested: string[] = []

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      requested.push(url)

      return Promise.resolve(new Response(JSON.stringify({ hello: url }), { status: 200 }))
    })
  )
})

afterAll(() => {
  vi.unstubAllGlobals()
})

describe('i18n config', () => {
  test('loads translations only from /locales for supported languages', async () => {
    const { default: i18n } = await import('./i18n')

    await i18n.changeLanguage('ru-RU')
    expect(i18n.resolvedLanguage).toBe('ru-RU')

    for (const hostile of ['../../api/v1/user', '//evil.example', 'en&x=1', 'xx-YY']) {
      await i18n.changeLanguage(hostile)
      expect(i18n.resolvedLanguage).toBe('en')
    }

    expect(requested.length).toBeGreaterThan(0)

    for (const url of requested) {
      expect(url).toMatch(/^\/locales\/[A-Za-z-]+\/translation\.json$/)
    }
  })
})
