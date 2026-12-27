import { joinLabeledValues } from './join-labeled-values.util'

describe('joinLabeledValues util', () => {
  test('joins label and value pairs', () => {
    expect(
      joinLabeledValues([
        ['Serial', 'abc'],
        ['SDK', 34],
      ])
    ).toBe('Serial: abc · SDK: 34')
  })

  test('leaves out missing values', () => {
    expect(
      joinLabeledValues([
        ['Serial', 'abc'],
        ['SDK', ''],
        ['Location', undefined],
        ['Group Origin', null],
        ['OS', '17.5'],
      ])
    ).toBe('Serial: abc · OS: 17.5')
  })

  test('keeps zero', () => {
    expect(joinLabeledValues([['Port', 0]])).toBe('Port: 0')
  })
})
