/*
 * The JWT secret signs every login token: anyone who knows it can sign in as any user,
 * admins included. The values below are the defaults from the examples and stf local;
 * they are public. An installation that says it is in production must not run on one.
 */
export const WEAK_SECRETS = new Set(['', 'kute kittykat', 'nosecret', 'secret', 'changeme'])
const MIN_LENGTH = 16

export interface SecretCheck {
    error?: string
    warning?: string
}

export const checkSecret = (secret: unknown, nodeEnv?: string): SecretCheck => {
    if (secret === undefined) {
        return {}
    }
    const value = String(secret)
    const weak = WEAK_SECRETS.has(value.trim().toLowerCase()) || value.length < MIN_LENGTH
    if (!weak) {
        return {}
    }
    const message = 'The JWT secret is a well-known or short value: anyone could sign in as any user. ' +
        'Generate one with `openssl rand -hex 32`.'
    return nodeEnv === 'production' ? {error: message} : {warning: message}
}
