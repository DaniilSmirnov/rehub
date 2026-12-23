import * as oauth2 from 'passport-oauth2'

// passport-oauth2 with a profile from the provider's user info endpoint
export default class Strategy extends oauth2.Strategy {
    private readonly userinfoURL: string

    constructor(options: any, verify: (...args: any[]) => void) {
        super(options, verify)
        if (!options.authorizationURL) {
            throw new TypeError('OAuth2Strategy requires a userinfoURL option')
        }
        this.userinfoURL = options.userinfoURL
        this.client.useAuthorizationHeaderforGET(true)
    }

    // passport-oauth2's OAuth client, which its typings leave out
    private get client(): any {
        return (this as any)._oauth2
    }

    userProfile(accessToken: string, callback: (err?: unknown, profile?: any) => void): void {
        this.client.get(this.userinfoURL, accessToken, (err: unknown, data: unknown) => {
            if (err) {
                return callback(err)
            }
            try {
                return callback(null, JSON.parse(String(data)))
            }
            catch (err) {
                return callback(err)
            }
        })
    }
}
