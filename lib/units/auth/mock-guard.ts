export interface MockGuardOptions {
    useBasicAuth?: boolean
    basicAuthUsername?: string
    basicAuthPassword?: string
    nodeEnv?: string
}

export interface MockGuardResult {
    error?: string
    warning?: string
}

const REAL_AUTH = 'auth-oauth2, auth-openid, auth-saml2 or auth-ldap'

/*
 * auth-mock signs in anyone who types an e-mail. That is fine for local
 * development, and the default compose files use it to get started, but an
 * installation that says it is in production must not run it open.
 */
export const checkMockAuth = (options: MockGuardOptions): MockGuardResult => {
    if (options.useBasicAuth) {
        if (!options.basicAuthUsername || !options.basicAuthPassword) {
            return {error: '--use-basic-auth needs --basic-auth-username and --basic-auth-password'}
        }
        return {
            warning: 'auth-mock lets anyone who passes basic auth sign in as any user. ' +
                `For real users use ${REAL_AUTH}.`
        }
    }

    if (options.nodeEnv === 'production') {
        return {
            error: 'auth-mock without basic auth lets anyone sign in as any user, and NODE_ENV is production. ' +
                `Use ${REAL_AUTH}, or protect the mock with --use-basic-auth.`
        }
    }

    return {
        warning: 'auth-mock lets anyone sign in as any user without a password. ' +
            `Use it only for development; for real users use ${REAL_AUTH}.`
    }
}
