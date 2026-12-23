import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import { StoreOpenMessage } from '../../../wire/wire.js'
import router from '../../base-device/support/router.js'
import transport from '../../base-device/support/transport.js'
import adb from '../support/adb.js'
export default syrup.serial()
    .dependency(router)
    .dependency(transport)
    .dependency(adb)
    .define(function(options, router, transport, adb) {
        let log = logger.createLogger('device:plugins:store')
        router.on(StoreOpenMessage, function(channel) {
            log.info('Opening Play Store')
            let reply = wireutil.reply(options.serial)
            adb.getDevice(options.serial).startActivity({
                action: 'android.intent.action.MAIN',
                component: 'com.android.vending/.AssetBrowserActivity', // FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
                // FLAG_ACTIVITY_BROUGHT_TO_FRONT
                // FLAG_ACTIVITY_NEW_TASK

                flags: 0x10600000
            })
                .then(function() {
                    transport.send([
                        channel,
                        reply.okay()
                    ])
                })
                .catch(function(err) {
                    log.error('Play Store could not be opened', err.stack)
                    transport.send([
                        channel,
                        reply.fail()
                    ])
                })
        })
    })
