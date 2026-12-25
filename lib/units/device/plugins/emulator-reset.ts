import {errorMessage as formatCaughtError} from '../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import group from './group.js'
import {consolePortOf, killEmulator} from './util/emulator-console.js'

// For an emulator of the provider's pool: once a user releases it, stop it, and the pool
// starts it again from the AVD's clean state, so that the next user gets a fresh device.
// The device process ends with the emulator and is forked anew when it comes back.
export default syrup.serial()
    .dependency(group)
    .define(function(options, group) {
        const log = logger.createLogger('device:plugins:emulator-reset')
        const port = consolePortOf(options.serial)
        if (!options.emulatorResetOnRelease || port === null) {
            return
        }
        group.on('leave', () => {
            log.info('Resetting the emulator for the next user')
            killEmulator(port).catch((err: unknown) => {
                log.warn('Unable to stop the emulator: %s', formatCaughtError(err))
            })
        })
    })
