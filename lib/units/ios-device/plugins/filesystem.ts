import syrup from '@devicefarmer/stf-syrup'
import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import { v4 as uuidv4 } from 'uuid'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import { FileSystemGetMessage,FileSystemListMessage } from '../../../wire/wire.js'
import router from '../../base-device/support/router.js'
import storage from '../../base-device/support/storage.js'
import transport from '../../base-device/support/transport.js'
export default syrup.serial()
    .dependency(router)
    .dependency(transport)
    .dependency(storage)
    .define(function(options, router, transport, storage) {
        const log = logger.createLogger('device:plugins:filesystem')
        let plugin = Object.create(null)

        const getIdbTarget = (dir: string ) => {
            let currentPath: string | string[] = dir.split('/')
            let rootDir = currentPath[1]
            if (['root', 'application', 'crashes'].indexOf(rootDir) !== -1) {
                return rootDir
            }
            else {
                return 'media'
            }
        }

        // idb's file access has no go-ios equivalent yet
        const unsupported = options.iosBackend === 'go-ios' && !options.isSimulator
        router.on(FileSystemGetMessage, function(channel, message) {
            let reply = wireutil.reply(options.serial)
            if (unsupported) {
                transport.send([channel, reply.fail('File access is not supported with the go-ios backend')])
                return
            }
            let file = message.file
            let currentPath: string | string[] = file.split('/')
            let target = getIdbTarget(file)
            let tempFileName = `tmp_${uuidv4()}`
            const storedFile = `/tmp/${tempFileName}`
            log.info('Retrieving file "%s" to %s', file, tempFileName)
            const jwt = message.jwt

            if (currentPath.length === 2) {
                currentPath = ''
            }
            else {
                currentPath = currentPath.slice(2).join('/').replace(' ', '\\ ')
            }

            execFile('idb', ['file', 'pull', `--${target}`, currentPath, storedFile, '--json', '--udid', options.serial],
                (error: import("child_process").ExecFileException | null, stdout: string, stderr: string) => {
                    if (error) {
                        log.error('Unable to pull file "%s"', file, stderr)
                        transport.send([
                            channel,
                            reply.fail('Could not pull file')
                        ])
                        return
                    }

                    void storage.store('blob', fs.createReadStream(storedFile), {
                        filename: path.basename(file),
                        contentType: 'application/octet-stream',
                        jwt: jwt
                    }).then((file) => {
                        transport.send([
                            channel,
                            reply.okay('success', file)
                        ])
                        fs.unlink(storedFile, (err) => {
                            if (err) {log.error('Error while deleting file "%s"', file, err)}
                        })
                    })
                        .catch((err: unknown) => {
                            log.error('Unable to store pulled file "%s": %s', file, String(err))
                            transport.send([channel, reply.fail('Could not store file')])
                        })
                }
            )
        })
        router.on(FileSystemListMessage, function(channel, message) {
            let reply = wireutil.reply(options.serial)
            if (unsupported) {
                transport.send([channel, reply.fail('File access is not supported with the go-ios backend')])
                return
            }
            let dirs: {name: string; mtime: string; atime: null; ctime: null; birthtime: null; mode: number; size: number}[] = []
            let rootDir = message.dir
            if (rootDir === '/') {
                dirs = [
                    {name: 'root', mtime: '1970-01-01T00:00:00.000Z', atime: null, ctime: null, birthtime: null, mode: 16877, size: 0},
                    {name: 'application', mtime: '1970-01-01T00:00:00.000Z', atime: null, ctime: null, birthtime: null, mode: 16877, size: 0},
                    {name: 'crashes', mtime: '1970-01-01T00:00:00.000Z', atime: null, ctime: null, birthtime: null, mode: 16877, size: 0},
                    {name: 'media', mtime: '1970-01-01T00:00:00.000Z', atime: null, ctime: null, birthtime: null, mode: 16877, size: 0}
                ]
                transport.send([
                    channel,
                    reply.okay('success', dirs)
                ])
            }
            let currentPath: string | string[] = message.dir.split('/')
            let target = getIdbTarget(message.dir)

            if (currentPath.length === 2) {
                currentPath = ''
            }
            else {
                currentPath = currentPath.slice(2).join('/').replace(' ', '\\ ')
            }

            execFile('idb', ['file', 'list', `--${target}`, currentPath, '--json', '--udid', options.serial],
                (error: import("child_process").ExecFileException | null, stdout: string, stderr: string) => {
                    if (error) {
                        log.warn('Unable to list directory "%s"', message.dir, stderr)
                        transport.send([
                            channel,
                            reply.fail(error.message)
                        ])
                        return
                    }

                    const rawDirs: {path: string}[] = JSON.parse(stdout)
                    let entries: {name: string; mtime: string; atime: null; ctime: null; birthtime: null; mode: number; size: number}[] = []
                    rawDirs.forEach((dir ) => {
                        let name = dir.path
                        let mode = 0o40365
                        if (name.includes('.')) {
                            mode = 0o555
                        }
                        entries.push({
                            name: name, mtime: '1970-01-01T00:00:00.000Z', atime: null, ctime: null, birthtime: null, mode: mode, size: 0
                        })
                    })

                    transport.send([
                        channel,
                        reply.okay('success', entries)
                    ])
                }
            )
        })
        return plugin
    })
