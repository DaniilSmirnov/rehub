import _ from 'lodash'
import logger from '../../util/logger.js'

const readyModules: string[] = []
const preparingModules: string[] = []

const log = logger.createLogger('device:readyness')

const printReadyness = () => {
    log.info(`Modules ready: ${readyModules}`)
    log.info(`Modules not ready: ${_.difference(preparingModules, readyModules)}`)
}

export const trackModuleReadyness = <Options extends object, Deps extends unknown[], Result, Returns extends unknown[]>(
    name: string, module: import('@devicefarmer/stf-syrup').SyrupI<Options, Deps, Result, Returns>
) => {
    const origBody = module.body
    if (!origBody) {
        throw new Error(`Module ${name} has no body`)
    }
    module.body = async(options: Options, ...args: Returns) => {
        preparingModules.push(name)
        printReadyness()
        const res = await origBody(options, ...args)
        readyModules.push(name)
        printReadyness()
        return res
    }
    return module
}
