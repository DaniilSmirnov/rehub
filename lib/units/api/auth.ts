// import * as jwtutil from '../../util/jwtutil.js'
// import * as urlutil from '../../util/urlutil.js'
// import dbapi from '../../db/api.js'
import { accessTokenAuth } from './helpers/securityHandlers.js';
export function auth(options: { secret: string; authUrl?: string }) {
    return function(req: import('express').Request & {options?: {secret: string}}, res: import('express').Response, next: import('express').NextFunction) {
        if (req.headers.authorization) { // needed for /app/api/v1/ requests
            req.options = {
                secret: options.secret
            }
            // The operation is not known yet: its scope is checked per operation (index.ts)
            accessTokenAuth(req, {checkScope: false})
                .then(() => {
                    next()
                })
                .catch((err) => {
                    res.status(err.status || 500)
                    res.json({message: err.message})
                })
        }
        else {
            res.status(401).json({message: 'Requires Authentication'})
        }
    }
}
