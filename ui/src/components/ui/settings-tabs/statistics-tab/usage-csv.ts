type Cell = string | number | undefined

// A cell starting with one of these would run as a formula in a spreadsheet
const FORMULA_START = /^[=+\-@\t\r]/

const formatCell = (value: Cell): string => {
  if (value === undefined) return ''

  const text = typeof value === 'number' ? String(value) : FORMULA_START.test(value) ? `'${value}` : value

  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export const toCsv = (rows: Cell[][]): string => rows.map((row) => row.map(formatCell).join(',')).join('\r\n')

export const downloadCsv = (fileName: string, rows: Cell[][]): void => {
  // The byte order mark makes Excel read the file as UTF-8
  const blob = new Blob(['\uFEFF', toCsv(rows)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')

  link.href = url
  link.download = fileName
  link.click()
  URL.revokeObjectURL(url)
}
