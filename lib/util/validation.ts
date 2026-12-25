export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isStringArray(value: unknown): value is string[] {
    return Array.isArray(value) && value.every(item => typeof item === 'string')
}

export function errorMessage(error: unknown): string {
    if (error instanceof Error) {return error.message}
    if (isRecord(error) && typeof error.message === 'string') {return error.message}
    return String(error)
}

export function errorStack(error: unknown): string {
    return error instanceof Error ? error.stack ?? error.message : errorMessage(error)
}

export function asError(value: unknown): Error {
    return value instanceof Error ? value : new Error(errorMessage(value), {cause: value})
}

export function errorDetails(value: unknown) {
    const record = isRecord(value) ? value : {}
    return {
        name: typeof record.name === 'string' ? record.name : undefined,
        data: typeof record.data === 'string' ? record.data : undefined,
        code: typeof record.code === 'string' || typeof record.code === 'number' ? record.code : undefined,
        status: typeof record.status === 'number' && Number.isInteger(record.status) && record.status >= 400 && record.status <= 599
            ? record.status : undefined
    }
}
