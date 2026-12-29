import { describe, expect, it } from 'vitest'

import { toCsv } from './usage-csv'

describe('toCsv', () => {
  it('joins cells and rows', () => {
    expect(
      toCsv([
        ['Device', 'Sessions'],
        ['Pixel 8', 3],
        ['Galaxy', undefined],
      ])
    ).toBe('Device,Sessions\r\nPixel 8,3\r\nGalaxy,')
  })

  it('quotes cells with commas, quotes and line breaks', () => {
    expect(toCsv([['a,b', 'say "hi"', 'two\nlines']])).toBe('"a,b","say ""hi""","two\nlines"')
  })

  it('keeps a spreadsheet from running a cell as a formula', () => {
    expect(toCsv([['=SUM(A1)', '+1', '-x', '@me', -5]])).toBe(
      ['=SUM(A1)', '+1', '-x', '@me'].map((cell) => `'${cell}`).join(',') + ',-5'
    )
  })
})
