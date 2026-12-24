import syrup from '@devicefarmer/stf-syrup'
import { WithToString } from '@u4/adbkit/dist/index.js'
import Promise from 'bluebird'
import fs from 'fs'
import path from 'path'
import util from 'util'
import devutil from '../../../util/devutil.js'
import logger from '../../../util/logger.js'
import { match,module,requiredMatch } from '../../../util/pathutil.js'
import * as streamutil from '../../../util/streamutil.js'
import abi from '../support/abi.js'
import adb from '../support/adb.js'
import sdk from '../support/sdk.js'
import Resource from './util/resource.js'
export default syrup.serial()
    .dependency(adb)
    .dependency(abi)
    .dependency(sdk)
    .dependency(devutil)
    .define(function(options, adb, abi, sdk, devutil) {
        let log = logger.createLogger('device:resources:minicap')
        let resources = {
            bin: new Resource({
                src: requiredMatch(abi.all.map(function(supportedAbi) {
                    return module(util.format('@devicefarmer/minicap-prebuilt/prebuilt/%s/bin/minicap%s', supportedAbi, abi.pie ? '' : '-nopie'))
                })),
                dest: [
                    '/data/local/tmp/minicap',
                    '/data/data/com.android.shell/minicap'
                ],
                comm: 'minicap',
                mode: 0o755
            }),
            lib: new Resource({
            // @todo The lib ABI should match the bin ABI. Currently we don't
            // have an x86_64 version of the binary while the lib supports it.
                src: match(abi.all.reduce<string[]>(function(all, supportedAbi) {
                    return all.concat([
                        module(util.format('@devicefarmer/minicap-prebuilt/prebuilt/%s/lib/android-%s/minicap.so', supportedAbi, sdk.previewLevel)),
                        module(util.format('@devicefarmer/minicap-prebuilt/prebuilt/%s/lib/android-%s/minicap.so', supportedAbi, sdk.level))
                    ])
                }, [])),
                dest: [
                    '/data/local/tmp/minicap.so',
                    '/data/data/com.android.shell/minicap.so'
                ],
                comm: 'minicap.so', // Not actually used for anything but log output
                mode: 0o755
            }),
            apk: new Resource({
                src: match([module('@devicefarmer/minicap-prebuilt/prebuilt/noarch/minicap.apk')]),
                dest: ['/data/local/tmp/minicap.apk'],
                comm: 'minicap.apk',
                mode: 0o755
            })
        }
        async function removeResource<T extends {dest: string | WithToString}>(res: T) {
            const out = await adb.getDevice(options.serial).shell(['rm', '-f', res.dest])
            await streamutil.readAll(out)
            return res
        }
        async function pushResource(res: { src: string|fs.ReadStream|undefined; dest: string; mode: number|undefined }) {
            if (res.src === undefined) {throw new Error('Resource source is unavailable')}
            const transfer = await adb.getDevice(options.serial).push(res.src, res.dest, res.mode)
            await transfer.waitForEnd()
            return res
        }
        async function installResource(res: Resource) {
            log.info('Installing "%s" as "%s"', res.src, res.dest)
            async function checkExecutable(res: { dest: string }) {
                const stats = await adb.getDevice(options.serial).stat(res.dest)
                return (stats.mode & fs.constants.S_IXUSR) === fs.constants.S_IXUSR
            }
            const removeResult = await removeResource(res)
            const res2 = await pushResource(removeResult)
            const ok = await checkExecutable(res2)
            if (!ok) {
                log.info('Pushed "%s" not executable, attempting fallback location', res.comm)
                res.shift()
                return installResource(res)
            }
            return res
        }
        function installAll() {
            let resourcesToBeinstalled: globalThis.Promise<Resource>[] = []
            if (resources.lib.src !== undefined) {
                resourcesToBeinstalled.push(installResource(resources.bin))
                resourcesToBeinstalled.push(installResource(resources.lib))
            }
            if (resources.apk.src !== undefined) {
                resourcesToBeinstalled.push(installResource(resources.apk))
            }
            return Promise.all(resourcesToBeinstalled)
        }
        function stop() {
            return devutil.killProcsByComm(resources.bin.comm, resources.bin.dest)
        }
        return stop()
            .then(installAll)
            .then(function() {
                return {
                    bin: resources.bin.dest,
                    lib: resources.lib.dest,
                    apk: resources.apk.dest,
                    run: function(mode: unknown, cmd: string) {
                        let runCmd
                        if (sdk.level >= 23) { // Use webp
                            runCmd = util.format('CLASSPATH=%s app_process /system/bin io.devicefarmer.minicap.Main %s', resources.apk.dest, cmd)
                        }
                        else { // Use jpeg
                            if (mode === 'minicap-bin' && resources.lib.src !== undefined) {
                                runCmd = util.format('LD_LIBRARY_PATH=%s exec %s %s', path.dirname(resources.lib.dest), resources.bin.dest, cmd)
                            }
                            else if (mode === 'minicap-apk' && resources.apk.src !== undefined) {
                                runCmd = util.format('CLASSPATH=%s app_process /system/bin io.devicefarmer.minicap.Main %s', resources.apk.dest, cmd)
                            }
                            else {
                                log.error('Missing resources/unknown minicap grabber: %s', mode)
                            }
                        }
                        if (!runCmd) {throw new Error('Minicap command is not configured')}
                        log.info(runCmd)
                        return Promise.resolve(adb.getDevice(options.serial).shell(runCmd))
                    }
                }
            })
    })
