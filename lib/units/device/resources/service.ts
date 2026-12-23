import util from 'util'
import syrup from '@devicefarmer/stf-syrup'
import semver from 'semver'
import {vendor} from '../../../util/pathutil.js'
import * as streamutil from '../../../util/streamutil.js'
import logger from '../../../util/logger.js'
import {Adb} from '@u4/adbkit'
import adb from '../support/adb.js'
export default syrup.serial()
    .dependency(adb)
    .define(function(options: {serial: string}, adb: any) {
        const log = logger.createLogger('device:resources:service')
        // The messages of its protocol are in ./stfservice/wire.ts, generated from
        // vendor/STFService/wire.proto (npm run protoc)
        const STFServiceResource = {
            requiredVersion: '3.0.0',
            pkg: 'jp.co.cyberagent.stf',
            main: 'jp.co.cyberagent.stf.Agent',
            apk: vendor('STFService/STFService.apk'),
            startIntent: {
                action: 'jp.co.cyberagent.stf.ACTION_START',
                component: 'jp.co.cyberagent.stf/.Service'
            },
            path: ''
        }
        // am startservice -a jp.co.cyberagent.stf.ACTION_START jp.co.cyberagent.stf/.Service
        function getPath(): Promise<string> {
            log.info('Calling getPath()')
            return adb.getDevice(options.serial).shell(['pm', 'path', STFServiceResource.pkg])
                .then(function(out: any) {
                    return streamutil.findLine(out, (/^package:/))
                        .timeout(15000)
                        .then(function(line: string) {
                            log.info(`getPath pm exec returned ${line}`)
                            return line.substr(8)
                        })
                })
        }
        function install() {
            log.info('Checking whether we need to install STFService')
            return getPath()
                .then(function(installedPath: string) {
                    log.info('Running version check')
                    return adb.getDevice(options.serial).shell(util.format("CLASSPATH='%s' exec app_process /system/bin '%s' --version 2>/dev/null", installedPath, STFServiceResource.main))
                        .then(function(out: any) {
                            return streamutil.readAll(out)
                                .timeout(10000)
                                .then(function(buffer: Buffer) {
                                    const version = buffer.toString()
                                    if (semver.satisfies(version, STFServiceResource.requiredVersion)) {
                                        return installedPath
                                    }
                                    else {
                                        throw new Error(util.format('Incompatible version %s', version))
                                    }
                                })
                        })
                })
                .catch(function() {
                    log.info('Installing STFService')
                    return adb.getDevice(options.serial).install(STFServiceResource.apk)
                        .then(function() {
                            log.info('Installed sucessfully')
                            return getPath()
                        }).catch((e: any) => {
                            log.error('INSTALLING ERROR' + e)
                        })
                })
        }
        function setPermission(path: string) {
            return adb.getDevice(options.serial).shell([
                'pm', 'grant', STFServiceResource.pkg,
                'android.permission.BLUETOOTH_CONNECT',
                'android.permission.SYSTEM_ALERT_WINDOW'
            ])
                .then(Adb.util.readAll)
                .then(function(out: Buffer) {
                    log.debug('output of granting permissions to STFService: ' + out.toString())
                    return path
                })
        }
        return install()
            .then(setPermission)
            .then(function(path: string) {
                adb.getDevice(options.serial).shell('ime enable jp.co.cyberagent.stf/.ADBKeyBoardService')
                adb.getDevice(options.serial).shell('ime set jp.co.cyberagent.stf/.ADBKeyBoardService')
                log.info('STFService up to date')
                STFServiceResource.path = path
                return STFServiceResource
            })
    })
