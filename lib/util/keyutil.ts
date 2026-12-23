import { KeyCodesMap } from '@u4/adbkit'
import util from 'util'

export const namedKey = function(/** @type {string} */ name: string) {
    const keyCode = 'KEYCODE_' + name.toUpperCase()
    if (!(keyCode in KeyCodesMap)) {
        throw new Error(util.format('Unknown key "%s"', name))
    }

    const value: unknown = Reflect.get(KeyCodesMap, keyCode)
    if (typeof value !== 'number') {throw new Error(`Invalid key code: ${name}`)}
    return value
}
export default {
    namedKey
}
