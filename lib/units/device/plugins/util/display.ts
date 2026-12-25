import {isRecord} from '../../../../util/validation.js'
import {errorMessage as formatCaughtError} from '../../../../util/validation.js'
import syrup from '@devicefarmer/stf-syrup'
import { EventEmitter } from 'node:events'
import util from 'util'

import devutil,{ type DisplayInfo } from '../../../../util/devutil.js'
import logger from '../../../../util/logger.js'
import * as streamutil from '../../../../util/streamutil.js'
import minicap from '../../resources/minicap.js'
import adb from '../../support/adb.js'
import options from '../screen/options.js'
import service from '../service.js'

const RETRY_ATTEMPTS = 5
const RETRY_DELAY_MS = 500

export interface DisplayProperties extends DisplayInfo {
    url?: string
}



/**
 * Surface of the `resources/minicap` syrup unit consumed here.
 * NOTE: `run(mode, cmd)` is the documented two-arg form. The `mode` argument
 * is ignored when SDK >= 23 (minicap is invoked via app_process). The single
 * argument form below is preserved verbatim from the original `display.js`;
 * it relies on minicap.run() tolerating an undefined `cmd` on legacy SDKs.
 */




export class Display extends EventEmitter {
    public id: number
    public properties: DisplayProperties

    constructor(id: number, properties: DisplayProperties) {
        super()
        this.id = id
        this.properties = properties
    }

    updateRotation(newRotation: number): void {
        this.properties.rotation = newRotation
        this.emit('rotationChange', newRotation)
    }
}

export default syrup.serial()
    .dependency(adb)
    .dependency(minicap)
    .dependency(service)
    .dependency(options)
    .dependency(devutil)
    .define(async function(
        _options,
        _adb,
        minicap,
        service,
        screenOptions,
        devutil
    ): Promise<Display> {
        const log = logger.createLogger('device:plugins:display')

        function infoFromMinicap(id: number): Promise<DisplayProperties> {
            return minicap.run(screenOptions.screenGrabber, util.format('-d %d -i', id))
                .then((stream) => streamutil.readAll(stream))
                .then(function(out): DisplayProperties {
                    const text = out.toString()
                    const errMatch = /^ERROR: (.*)$/.exec(text)
                    if (errMatch) {
                        throw new Error(errMatch[1])
                    }
                    try {
                        const value: unknown = JSON.parse(text)
                        if (!isRecord(value)) {throw new Error('Invalid display properties')}
                        const {id, width, height, xdpi, ydpi, fps, density, rotation, secure, size} = value
                        if (typeof id !== 'number' || typeof width !== 'number' || typeof height !== 'number'
                            || typeof xdpi !== 'number' || typeof ydpi !== 'number' || typeof fps !== 'number'
                            || typeof density !== 'number' || typeof rotation !== 'number' || typeof secure !== 'boolean'
                            || typeof size !== 'number') {throw new Error('Invalid display properties')}
                        return {id, width, height, xdpi, ydpi, fps, density, rotation, secure, size}
                    }
                    catch {
                        throw new Error(text)
                    }
                })
        }

        function infoFromService(id: number): Promise<DisplayProperties> {
            return service.getDisplay(id)
        }

        async function readInfoOnce(id: number): Promise<DisplayProperties> {
            try {
                const info = await devutil.getDisplayInfo(id)
                if (info.width > 0 && info.height > 0) {
                    return info
                }
                log.warn(util.format('devutil.getDisplayInfo returned zero dimensions for id=%s, falling back', id))
            }
            catch (err: unknown) {
                log.warn(util.format('devutil.getDisplayInfo failed for id=%s: %s', id, formatCaughtError(err)))
            }

            try {
                return await infoFromService(id)
            }
            catch {
                return await infoFromMinicap(id)
            }
        }

        async function readInfo(id: number): Promise<Display> {
            log.info('Reading display info')

            let lastErr: unknown = null
            for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt++) {
                try {
                    const properties = await readInfoOnce(id)
                    if (properties.width > 0 && properties.height > 0) {
                        properties.url = screenOptions.publicUrl
                        return new Display(id, properties)
                    }
                    log.warn(util.format(
                        'Display info attempt %d/%d returned zero dimensions, retrying',
                        attempt,
                        RETRY_ATTEMPTS
                    ))
                } catch (err: unknown) {
                    lastErr = err
                    log.warn(util.format(
                        'Display info attempt %d/%d failed: %s',
                        attempt,
                        RETRY_ATTEMPTS,
                        formatCaughtError(err)
                    ))
                }
                if (attempt < RETRY_ATTEMPTS) {
                    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS))
                }
            }

            // Last resort: return whatever the legacy paths give us (even if zero) so
            // downstream code keeps its existing behaviour rather than crashing the unit.
            const lastErrMessage = lastErr instanceof Error ? lastErr.message : 'none'
            log.fatal(util.format(
                'Unable to obtain positive display dimensions after %d attempts. lastErr=%s',
                RETRY_ATTEMPTS,
                lastErrMessage
            ))
            const properties = await infoFromService(id).catch(() => infoFromMinicap(id))
            properties.url = screenOptions.publicUrl
            return new Display(id, properties)
        }

        const display = await readInfo(0)
        service.on('rotationChange', (data) => {
            display.updateRotation(data.rotation)
        })
        return display
    })
