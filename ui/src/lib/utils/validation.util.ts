export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const errorMessage = (error: unknown, fallback: string): string => {
  if (error instanceof Error) return error.message || fallback

  if (isRecord(error) && typeof error.message === 'string') return error.message || fallback

  return fallback
}

export const requireString = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || !value) throw new Error(`Missing ${name}`)

  return value
}
