type LabeledValue = [label: string, value: string | number | null | undefined]

/** `Serial: X · OS: 14`, leaving out the values a device did not report instead of printing `SDK: ` or `undefined` */
export const joinLabeledValues = (pairs: LabeledValue[]): string =>
  pairs
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([label, value]) => `${label}: ${value}`)
    .join(' · ')
