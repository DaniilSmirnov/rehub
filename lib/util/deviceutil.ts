import type { DeviceDocument,UserDocument } from '../db/documents.js'
import { createDictionary } from './dictionary.js'
import { isClaimLive } from './owner-claim.js'

let deviceutil = createDictionary({
isOwnedByUser: function(device: DeviceDocument, user: Pick<UserDocument, 'email' | 'privilege'>) {
    return device.present &&
        device.ready &&
        device.owner &&
        (device.owner.email === user.email || user.privilege === 'admin') &&
        device.using
},
isAddable: function(device: DeviceDocument, _user?: Pick<UserDocument, 'email' | 'privilege'>) {
    return device.present &&
        device.ready &&
        !device.using &&
        !device.owner &&
        // Held for whoever is coming back to it after a reboot: ready and unowned, but not free
        !device.claimed &&
        !isClaimLive(device, Date.now())
},
progressUp: (sendProgress: (arg0: string,arg1: number) => void, value = 0, incr = 10, max = 50): () => void => {
    let timer: string|number|NodeJS.Timeout|undefined
    const loop = () => {
        timer = setTimeout(() => {
            value += incr
            if (value >= max) {
                sendProgress('pushing_app', max)
                return
            }
            sendProgress('pushing_app', value)
            loop()
        }, 500)
    }
    loop()
    return () => clearTimeout(timer)
}
})



/** @returns {() => void} stop */

export default deviceutil
