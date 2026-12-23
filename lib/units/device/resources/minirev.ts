import syrup from '@devicefarmer/stf-syrup'
import { WithToString } from '@u4/adbkit/dist/index.js'
import Promise from 'bluebird'
import fs from 'fs'
import util from 'util'
import devutil from '../../../util/devutil.js'
import logger from '../../../util/logger.js'
import { requiredMatch,vendor } from '../../../util/pathutil.js'
import * as streamutil from '../../../util/streamutil.js'
import abi from '../support/abi.js'
import adb from '../support/adb.js'
import Resource from './util/resource.js'
export default syrup.serial()
    .dependency(adb)
    .dependency(abi)
    .dependency(devutil)
    .define(function(options, adb, abi, devutil) {
        let log = logger.createLogger('device:resources:minirev')
        let resources = {
            bin: new Resource({
                src: requiredMatch(abi.all.map(function(supportedAbi) {
                    return vendor(util.format('minirev/%s/minirev%s', supportedAbi, abi.pie ? '' : '-nopie'))
                })),
                dest: [
                    '/data/local/tmp/minirev',
                    '/data/data/com.android.shell/minirev'
                ],
                comm: 'minirev',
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
            return Promise.all([
                installResource(resources.bin)
            ])
        }
        function stop() {
            return devutil.killProcsByComm(resources.bin.comm, resources.bin.dest)
        }
        return stop()
            .then(installAll)
            .then(function() {
                return {
                    bin: resources.bin.dest,
                    stop: stop
                }
            })
    })
