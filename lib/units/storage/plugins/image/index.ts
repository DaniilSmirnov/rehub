import http from 'http'
import express from 'express'
import logger from '../../../../util/logger.js'
import * as requtil from '../../../../util/requtil.js'
import parseCrop from './param/crop.js'
import parseGravity from './param/gravity.js'
import get from './task/get.js'
import transform from './task/transform.js'
import rateLimitConfig from '../../../ratelimit/index.js'

export interface ImagePluginOptions {
    port: number
    storageUrl: string
    concurrency: number
    // Accepted for compatibility with existing command lines; the plugin
    // serves only GET requests and keeps no session.
    ssid?: string
    secret?: string
    [key: string]: any
}

export default function(options: ImagePluginOptions): void {
    const log = logger.createLogger('storage:plugins:image')
    const app = express()
    const server = http.createServer(app)
    // eslint-disable-next-line new-cap
    const route = express.Router()
    app.use(rateLimitConfig)
    app.set('strict routing', true)
    app.set('case sensitive routing', true)
    app.set('trust proxy', true)
    app.use(route)
    route.get('/s/image/:id/:name', requtil.limit(options.concurrency, (req: express.Request, res: express.Response) => {
        const orig = `/s/blob/${req.params.id}/${req.params.name}`
        log.info('Transforming image %s', orig)
        return get(orig, options, req)
            .then((stream: NodeJS.ReadableStream) => transform(stream, {
                crop: parseCrop(req.query.crop),
                gravity: parseGravity(req.query.gravity)
            }))
            .then((out: NodeJS.ReadableStream) => {
                res.status(200)
                if (typeof req.query.download !== 'undefined') {
                    res.set('Content-Disposition', 'attachment; filename="' + req.params.name.replace(/["\\]/g, '_') + '"')
                }
                out.pipe(res)
            })
            .catch((err: any) => {
                log.error('Unable to transform resource "%s": %s', req.params.id, err?.stack)
                res.status(500)
                    .json({
                        success: false
                    })
            })
    }))
    server.listen(options.port)
    log.info('Listening on port %s', options.port)
}
