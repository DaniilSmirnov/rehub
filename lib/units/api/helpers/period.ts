const DAY_MS = 24 * 3600 * 1000
export const DEFAULT_PERIOD_DAYS = 30

export type Period = {from: number, to: number}

const parseTime = (value: unknown): number | null | undefined => {
    if (value === undefined || value === null || value === '') {
        return undefined
    }
    const time = value instanceof Date ? value.getTime() : new Date(String(value)).getTime()
    return Number.isNaN(time) ? null : time
}

/** Reads ?from=&to= (ISO 8601). Returns an error text for bad input. */
export function parsePeriod(query: Record<string, unknown>, now = Date.now(), defaultDays?: number): Period | {from?: number, to?: number} | string {
    const from = parseTime(query.from)
    const to = parseTime(query.to)
    if (from === null || to === null) {
        return 'from and to must be ISO 8601 dates'
    }
    if (from !== undefined && to !== undefined && from > to) {
        return 'from must not be after to'
    }
    if (defaultDays === undefined) {
        return {from, to}
    }
    const end = to ?? now
    return {from: from ?? end - defaultDays * DAY_MS, to: end}
}
