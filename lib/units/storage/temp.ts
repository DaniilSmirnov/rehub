import {errorDetails} from '../../util/validation.js'
import {errorMessage as formatCaughtError, errorStack as caughtErrorStack} from '../../util/validation.js'
import bodyParser from 'body-parser'
import cookieParser from 'cookie-parser'
import cookieSession from 'cookie-session'
import crypto from 'crypto'
import express from 'express'
import http from 'http'
import path from 'path'
import util from 'util'
import db from '../../db/index.js'
import bundletool from '../../util/bundletool.js'
import publicDownload, {ForbiddenAddressError} from '../../util/public-download.js'
import logger from '../../util/logger.js'
import * as requtil from '../../util/requtil.js'
import Storage from '../../util/storage.js'
import { accessTokenAuth } from '../api/helpers/securityHandlers.js'
import rateLimitConfig from '../ratelimit/index.js'

import formidable from 'formidable'

interface TempOptions {
    publicIp?: string
    ssid: string
    secret: string
    authUrl?: string
    port: number
    cacheDir?: string
    saveDir?: string
    maxFileSize: number
    // POST /s/download may fetch from private networks
    allowPrivateDownloads?: boolean
    bundletoolPath: string
    keystore: {
        ksPath: string
        ksPass: string
        ksKeyAlias: string
        ksKeyPass: string
        ksKeyalg: string
        ksKeysize: string
        ksDname: string
        ksValidity: string
    }
}

interface StoredFile {
    field: string
    id: string
    name: string
    path: string
    isAab?: boolean
}

interface ResourceResponse {
    date: Date
    plugin: string
    id: string
    name: string
    href: string
}

export default async function (options: TempOptions) {
    await db.connect()

    const log = logger.createLogger('storage:temp')
    const app = express()
    const server = http.createServer(app)
    const storage = new Storage()
    const route = express.Router()

    app.set('strict routing', true)
    app.set('case sensitive routing', true)
    app.set('trust proxy', true)

    app.use((req, res, next) => {
        res.setHeader('X-devicehub-unit', 'storage')
        next()
    })

    app.use(rateLimitConfig)
    app.use(cookieSession({
        name: options.ssid,
        keys: [options.secret]
    }))
    app.use(cookieParser())

    app.use(async (req, res, next) => {
        req.options = {
            secret: options.secret
        }
        try {
            await accessTokenAuth(req)
            next()
        } catch (err: unknown) {
            if (options.authUrl) {
                res.status(303)
                res.setHeader('Location', options.authUrl)
            } else {
                res.status(errorDetails(err).status || 500)
            }
            res.json({ message: formatCaughtError(err) })
        }
    })

    app.use(bodyParser.json())
    app.use(route)

    storage.on('timeout', (id) => {
        log.info('Cleaning up inactive resource %s', id)
    })

    // For the device units, which have no database: answers 204 while the token is valid,
    // and the auth middleware above answers 401 once it is revoked or expired
    route.get('/s/token', (_req, res) => {
        res.sendStatus(204)
    })

    route.post('/s/download/:plugin', async (req, res) => {
        try {
            requtil.validateBody(req.body, {url: [requtil.notEmpty]})

            // The URL comes from the user: the server must not fetch its own network for them
            const file = await publicDownload(String(req.body.url), {
                dir: options.cacheDir,
                allowPrivate: options.allowPrivateDownloads
            })

            // The name comes from the URL, so the copy has a /s/blob/<id>/<name> address
            const name = path.basename(new URL(String(req.body.url)).pathname) || 'download'
            const storedFile = {
                id: storage.store({...file, name}),
                name
            }

            const plugin = req.params.plugin
            res.status(201).json({
                success: true,
                resource: {
                    date: new Date(),
                    plugin: plugin,
                    id: storedFile.id,
                    name: storedFile.name,
                    href: util.format(
                        '/s/%s/%s%s',
                        plugin,
                        storedFile.id,
                        storedFile.name ? util.format('/%s', path.basename(storedFile.name)) : ''
                    )
                }
            })
        } catch (err: unknown) {
            if (err instanceof requtil.ValidationError) {
                res.status(400).json({
                    success: false,
                    error: 'ValidationError',
                    validationErrors: err.errors
                })
                return
            }
            if (err instanceof ForbiddenAddressError) {
                log.warn('Refused to download %s: %s', String(req.body?.url), err.message)
                res.status(403).json({success: false, error: 'ForbiddenAddress'})
                return
            }

            log.error('Error storing resource %s', caughtErrorStack(err))
            res.status(500).json({
                success: false,
                error: 'ServerError'
            })
        }
    })

    route.post('/s/upload/:plugin', async (req, res) => {
        try {
            const form = new formidable.IncomingForm({
                maxFileSize: options.maxFileSize,
                uploadDir: options.saveDir
            })



            const aabFiles = new WeakSet<formidable.File>()
            form.on('fileBegin', (name, file: formidable.File) => {
                file.name = file.name ?? 'upload'
                if (/\.aab$/.test(file.name)) {
                    aabFiles.add(file)
                }
                const md5 = crypto.createHash('md5')
                file.name = md5.update(file.name).digest('hex')
            })

            const { files } = await new Promise<{ fields: formidable.Fields; files: formidable.Files }>((resolve, reject) => {
                form.parse(req, (err, fields, files) => {
                    if (err) {
                        reject(err)
                    } else {
                        resolve({ fields, files })
                    }
                })
            })

            const storedFiles: StoredFile[] = Object.entries(files).flatMap(([field, value]) =>
                (Array.isArray(value) ? value : [value]).map(file => ({field, file}))).map(({field, file}) => {
                const uploadedFile = Object.assign(file, {name: file.name ?? 'upload', isAab: aabFiles.has(file)})
                log.info('Uploaded %s to %s', file.name, file.path)
                return {
                    field: field,
                    id: storage.store(uploadedFile),
                    name: uploadedFile.name,
                    path: file.path,
                    isAab: uploadedFile.isAab
                }
            })

            const processedFiles = await Promise.all(
                storedFiles.map((file) =>
                    bundletool({
                        bundletoolPath: options.bundletoolPath,
                        keystore: options.keystore,
                        file: file
                    })
                )
            )

            const mapped: Record<string, ResourceResponse> = Object.create(null)
            processedFiles.forEach((file) => {
                const plugin = req.params.plugin
                mapped[file.field] = {
                    date: new Date(),
                    plugin: plugin,
                    id: file.id,
                    name: file.name,
                    href: util.format(
                        '/s/%s/%s%s',
                        plugin,
                        file.id,
                        file.name ? util.format('/%s', path.basename(file.name ?? 'download')) : ''
                    )
                }
            })

            res.status(201).json({
                success: true,
                resources: mapped
            })
        } catch (err: unknown) {
            log.error('Error storing resource %s', caughtErrorStack(err))
            res.status(500).json({
                success: false,
                error: 'ServerError'
            })
        }
    })

    route.get('/s/blob/:id/:name', (req, res) => {
        const file = storage.retrieve(req.params.id)
        if (file) {
            if (typeof req.query.download !== 'undefined') {
                res.set('Content-Disposition', 'attachment; filename="' + path.basename(file.name ?? 'download') + '"')
            }
            // The type is whatever the uploader claimed: never let a browser run it as a page
            res.set('Content-Type', file.type ?? 'application/octet-stream')
            res.set('X-Content-Type-Options', 'nosniff')
            res.set('Content-Security-Policy', "default-src 'none'; sandbox")
            res.sendFile(file.path)
        } else {
            res.sendStatus(404)
        }
    })

    server.listen(options.port)
    log.info('Listening on port %s', options.port)
}
