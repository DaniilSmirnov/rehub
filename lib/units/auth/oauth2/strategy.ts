import * as oauth2 from 'passport-oauth2';
class Strategy extends oauth2.Strategy {
    declare authenticate: import('passport').Strategy['authenticate']
    declare _userinfoURL: string

    constructor(options: oauth2.StrategyOptions & {userinfoURL: string}, verify: oauth2.VerifyFunction<unknown, unknown>) {
        super(options, verify)
        if (!options.userinfoURL) {
            throw new TypeError('OAuth2Strategy requires a userinfoURL option')
        }
        this._userinfoURL = options.userinfoURL
        this._oauth2.useAuthorizationHeaderforGET(true)
    }
    userProfile(accessToken: string, callback: (arg0: Error|null,arg1?: unknown) => void) {
        this._oauth2.get(this._userinfoURL, accessToken, function(err, data) {
            if (err) {
                return callback(new Error('OAuth userinfo request failed', {cause: err}))
            }
            try {
                return callback(null, JSON.parse(typeof data === 'string' ? data : data?.toString() ?? ''))
            }
            catch (err: unknown) {
                return callback(new Error('OAuth userinfo request failed', {cause: err}))
            }
        })
    }
}


export default Strategy
