import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import properties from './properties.js'
export default syrup.serial()
    .dependency(properties)
    .define(function(options, properties) {
        let log = logger.createLogger('device:support:sdk')
        return (function() {
            let level = parseInt(properties['ro.build.version.sdk'], 10)
            let previewDelta = parseInt(properties['ro.build.version.preview_sdk'], 10) || 0
            let previewLevel = level + previewDelta
            let sdk = {
                level: level,
                previewDelta: previewDelta,
                previewLevel: previewLevel,
                release: properties['ro.build.version.release']
            }
            if (sdk.previewDelta) {
                log.info('Supports SDK %s (base %s, preview delta +%s)', sdk.previewLevel, sdk.level, sdk.previewDelta)
            }
            else {
                log.info('Supports SDK %s', sdk.level)
            }
            return sdk
        })()
    })
