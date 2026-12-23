import {errorDetails} from '../../util/validation.js'
import {errorMessage as formatCaughtError, errorStack as caughtErrorStack} from '../../util/validation.js'
import { S3 } from '@aws-sdk/client-s3'
import { fromIni } from '@aws-sdk/credential-providers'
import bodyParser from 'body-parser'
import express from 'express'
import validator from 'express-validator'
import fs from 'fs'
import http from 'http'
import path from 'path'
import util from 'util'
import { v4 as uuidv4 } from 'uuid'
import db from '../../db/index.js'
import logger from '../../util/logger.js'
import { accessTokenAuth } from '../api/helpers/securityHandlers.js'
import rateLimitConfig from '../ratelimit/index.js'


import formidable from 'formidable'

interface S3Options {
    profile: string
    endpoint?: string
    bucket: string
    maxFileSize: number
    port: number
    secret: string
}

interface UploadedFile {
    field: string
    id: string
    name: string
    temppath: string
}

interface ResourceResponse {
    date: Date
    plugin: string
    id: string
    name: string
    href: string
}

export const createApp = (options: S3Options, s3: S3) => {
    const log = logger.createLogger('storage:s3')
    const app = express()

    app.set('strict routing', true)
    app.set('case sensitive routing', true)
    app.set('trust proxy', true)
    app.use(rateLimitConfig)

    // Same check as storage-temp: every file belongs to a logged in user
    app.use(async (req, res, next) => {
        req.options = {
            secret: options.secret
        }
        try {
            await accessTokenAuth(req)
            next()
        } catch (err: unknown) {
            res.status(errorDetails(err).status || 500).json({ message: formatCaughtError(err) })
        }
    })

    app.use(bodyParser.json())
    app.use(validator())

    const putObject = async(plugin: string, file: formidable.File): Promise<string> => {
        const id = uuidv4()
        try {
            await s3.putObject({
                Key: id,
                Body: fs.createReadStream(file.path),
                Bucket: options.bucket,
                Metadata: {
                    plugin: plugin,
                    name: file.name ?? 'upload'
                }
            })

            log.info('Stored %s as %s/%s', file.name, options.bucket, id)
            return id
        } catch (err: unknown) {
            log.error('Unable to store %s as %s/%s: %s', file.path, options.bucket, id, caughtErrorStack(err))
            throw err
        }
    }

    const getHref = (plugin: string, id: string, name: string) =>
        util.format('/s/%s/%s%s', plugin, id, name ? '/' + path.basename(name) : '')

    app.post('/s/upload/:plugin', async (req, res) => {
        try {
            const form = new formidable.IncomingForm({
                maxFileSize: options.maxFileSize
            })

            const plugin = req.params.plugin
            const {files} = await new Promise<{files: formidable.Files}>((resolve, reject) => {
                form.parse(req, (error, _fields, files) => error ? reject(error) : resolve({files}))
            })

            const uploadRequests = Object.entries(files).flatMap(([field, value]) => (Array.isArray(value) ? value : [value]).map(file => ({field, file}))).map(async ({field, file}) => {
                const id = await putObject(plugin, file)
                log.info('Store screenshot: %s %s', file.path, file.name)
                return {
                    field,
                    id: id,
                    name: file.name ?? 'upload',
                    temppath: file.path
                }
            })

            const storedFiles: UploadedFile[] = await Promise.all(uploadRequests)

            const mapped: Record<string, ResourceResponse> = Object.create(null)
            storedFiles.forEach((file) => {
                mapped[file.field] = {
                    date: new Date(),
                    plugin: plugin,
                    id: file.id,
                    name: file.name ?? 'upload',
                    href: getHref(plugin, file.id, file.name)
                }
            })

            res.status(201).json({
                success: true,
                resources: mapped
            })

            // Cleanup temp files
            const unlinkAsync = util.promisify(fs.unlink)
            await Promise.all(
                storedFiles.map(async (file) => {
                    try {
                        await unlinkAsync(file.temppath)
                    } catch (err: unknown) {
                        log.warn('Unable to clean up %s: %s', file.temppath, caughtErrorStack(err))
                    }
                })
            )
        } catch (err: unknown) {
            log.error('Error storing resource %s', caughtErrorStack(err))
            res.status(500).json({
                success: false,
                error: 'ServerError'
            })
        }
    })

    app.get('/s/blob/:id/:name', async (req, res) => {
        try {
            const params = {
                Key: req.params.id,
                Bucket: options.bucket
            }

            const data = await s3.getObject(params)

            res.set({
                'Content-Type': data.ContentType
            })
            res.send(data.Body)
        } catch (err: unknown) {
            log.error('Unable to retrieve %s: %s', req.params.id, caughtErrorStack(err))
            res.sendStatus(404)
        }
    })

    return app
}

export default async function (options: S3Options) {
    const log = logger.createLogger('storage:s3')
    await db.connect()

    const s3 = new S3({
        // JS SDK v3 switched credential providers from classes to functions.
        // This is the closest approximation from codemod of what your application needs.
        // Reference: https://www.npmjs.com/package/@aws-sdk/credential-providers
        credentials: fromIni({
            profile: options.profile
        }),
        endpoint: options.endpoint
    })

    const server = http.createServer(createApp(options, s3))
    server.listen(options.port)
    log.info('Listening on port %s', options.port)
}
