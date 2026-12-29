import { describe, expect, it } from 'vitest'

import { tokenFromUrl, urlWithoutToken } from './url-token.util'

const url = (search: string, hash: string) => ({ pathname: '/', search, hash })

describe('tokenFromUrl', () => {
  it('reads the token from the route in the fragment', () => {
    expect(tokenFromUrl(url('', '#/?jwt=a.b.c'))).toBe('a.b.c')
    expect(tokenFromUrl(url('', '#/devices?x=1&jwt=a.b.c'))).toBe('a.b.c')
  })

  it('still reads ?jwt= from an embedding page', () => {
    expect(tokenFromUrl(url('?jwt=a.b.c', '#/devices'))).toBe('a.b.c')
  })

  it('finds none without a token', () => {
    expect(tokenFromUrl(url('', '#/devices'))).toBeNull()
  })
})

describe('urlWithoutToken', () => {
  it('drops the token and keeps the route', () => {
    expect(urlWithoutToken(url('', '#/?jwt=a.b.c'))).toBe('/#/')
    expect(urlWithoutToken(url('', '#/control/S1?jwt=a.b.c&tab=logs'))).toBe('/#/control/S1?tab=logs')
    expect(urlWithoutToken(url('?jwt=a.b.c&lang=ru', '#/devices'))).toBe('/?lang=ru#/devices')
    expect(urlWithoutToken(url('', '#/devices'))).toBe('/#/devices')
  })
})
