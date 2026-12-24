import {errorMessage as formatCaughtError} from '../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import Bluebird from 'bluebird'
import _ from 'lodash'
import {Utils} from '@u4/adbkit'
import logger from '../../../util/logger.js'
import adb from '../support/adb.js'
import service from '../resources/service.js'
import group from './group.js'
import service$0 from './service.js'
import {checkCleanupFolders, entriesToRemove} from './util/cleanup-folders.js'
import {checkClearPackages, RebootSchedule, SETTINGS_RESET} from './util/cleanup-policy.js'

export interface CleanupOptions {
    serial: string
    cleanup?: boolean
    cleanupDisableBluetooth?: boolean
    cleanupBluetoothBonds?: boolean
    cleanupFolder?: string[]
    cleanupClearPackages?: string[]
    cleanupResetSettings?: boolean
    cleanupRebootEvery?: number
}

export interface CleanupPlugin {
    removePackages?: () => Promise<unknown>
    disableBluetooth?: () => Promise<unknown> | undefined
    cleanBluetoothBonds?: () => Promise<unknown> | undefined
    cleanFolders?: () => Promise<unknown>
    clearPackages?: () => Promise<unknown>
    resetSettings?: () => Promise<unknown> | undefined
}

export default syrup.serial()
    .dependency(adb)
    .dependency(service)
    .dependency(group)
    .dependency(service$0)
    .define(function(options, adb, stfservice, group, service) {
        const log = logger.createLogger('device:plugins:cleanup')
        const plugin: CleanupPlugin = Object.create(null)
        if (!options.cleanup) {
            return plugin
        }
        // Each throws on a system folder or package, which stops the device unit rather than risk
        // wiping it
        const cleanupFolders = checkCleanupFolders(options.cleanupFolder)
        if (cleanupFolders.length) {
            log.info('Cleanup folders: %s', cleanupFolders.join(', '))
        }
        const clearPackages = checkClearPackages(options.cleanupClearPackages)
        if (clearPackages.length) {
            log.info('Cleanup clears the data of: %s', clearPackages.join(', '))
        }
        const rebootSchedule = new RebootSchedule(Number(options.cleanupRebootEvery) || 0)

        const device = () => adb.getDevice(options.serial)
        const shell = (command: string[]) => device().shell(command).then(Utils.readAll)

        function listPackages(): Promise<string[]> {
            return Promise.resolve().then(() => device().getPackages())
        }
        function uninstallPackage(pkg: string) {
            log.info('Cleaning up package "%s"', pkg)
            return device().uninstall(pkg)
                .catch(function(err: unknown) {
                    log.warn('Unable to clean up package "%s": %s', pkg, formatCaughtError(err))
                    return true
                })
        }
        function cleanFolder(folder: string) {
            log.info('Cleaning up folder "%s"', folder)
            return device().readdir(folder)
                .then(function(entries: {name: string}[]) {
                    const remove = entriesToRemove(folder, entries.map(entry => entry.name))
                    return Bluebird.map(remove, function(file) {
                        log.info('Removing "%s"', file)
                        return shell(['rm', '-rf', file])
                    }, {concurrency: 4})
                })
                .catch(function(err: unknown) {
                    log.warn('Unable to clean up folder "%s": %s', folder, formatCaughtError(err))
                })
        }
        function clearPackage(pkg: string) {
            log.info('Clearing the data of "%s"', pkg)
            return shell(['pm', 'clear', pkg])
                .catch((err: unknown) => log.warn('Unable to clear the data of "%s": %s', pkg, formatCaughtError(err)))
        }

        return Bluebird.resolve(listPackages())
            .then(function(initialPackages) {
                initialPackages.push(stfservice.pkg)
                plugin.removePackages = function() {
                    return listPackages()
                        .then(function(currentPackages) {
                            const remove = _.difference(currentPackages, initialPackages)
                            return Bluebird.map(remove, uninstallPackage)
                        })
                }
                plugin.disableBluetooth = function() {
                    if (!options.cleanupDisableBluetooth) {
                        return
                    }
                    return service.getBluetoothStatus()
                        .then(function(enabled: boolean) {
                            if (enabled) {
                                log.info('Disabling Bluetooth')
                                return service.setBluetoothEnabled(false)
                            }
                        })
                }
                plugin.cleanBluetoothBonds = function() {
                    if (!options.cleanupBluetoothBonds) {
                        return
                    }
                    log.info('Cleanup Bluetooth bonds')
                    return service.cleanBluetoothBonds()
                }
                plugin.cleanFolders = function() {
                    return Bluebird.each(cleanupFolders, cleanFolder)
                }
                plugin.clearPackages = function() {
                    return Bluebird.each(clearPackages, clearPackage)
                }
                plugin.resetSettings = function() {
                    if (!options.cleanupResetSettings) {
                        return
                    }
                    log.info('Resetting font size, animations and rotation')
                    return Bluebird.each(SETTINGS_RESET, command => shell(command)
                        .catch((err: unknown) => log.warn('Unable to run "%s": %s', command.join(' '), formatCaughtError(err))))
                }
                group.on('leave', function() {
                    const reboot = rebootSchedule.sessionEnded()
                    return Promise.all([
                        plugin.removePackages!(),
                        plugin.cleanBluetoothBonds!(),
                        plugin.disableBluetooth!(),
                        plugin.cleanFolders!(),
                        plugin.clearPackages!(),
                        plugin.resetSettings!(),
                    ])
                        .then(() => {
                            if (reboot) {
                                // The unit goes down with the device and the provider starts it again
                                log.important('Rebooting after %s sessions', String(options.cleanupRebootEvery))
                                return device().reboot()
                            }
                        })
                        .catch((err: unknown) => log.warn('Cleanup failed: %s', formatCaughtError(err)))
                })
            })
            .return(plugin)
    })
