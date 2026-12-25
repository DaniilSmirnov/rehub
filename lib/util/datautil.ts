import * as browserData from '@devicefarmer/stf-browser-db'
import * as deviceData from '@devicefarmer/stf-device-db'
import type { DeviceDocument,UserDocument } from '../db/documents.js'
import { createDictionary } from './dictionary.js'
import { isClaimLive } from './owner-claim.js'

const datautil = createDictionary({
applyData: function(device: Partial<DeviceDocument> & Pick<DeviceDocument, 'serial'>) {
    let match: ReturnType<typeof deviceData.find> = null
    try {
        match = deviceData.find({
            model: device.model,
            name: device.product
        })
    }
    catch (_e: unknown) {
        match = null
    }
    if (match) {
        device.name = match.name.id
        device.releasedAt = match.date
        device.image = match.image
        device.cpu = match.cpu
        device.memory = match.memory
        if (match.display && match.display.s) {
            device.display = device.display || {}
            device.display.inches = match.display.s
        }
    }
    return device
},
applyBrowsers: function(device: Partial<DeviceDocument> & Pick<DeviceDocument, 'serial'>) {
    if (device.browser) {
        device.browser.apps.forEach(function(app: {type: string; developer?: string}) {
            let data = browserData[app.type]
            if (data) {
                app.developer = data.developer
            }
        })
    }
    return device
},
applyOwner: function(device: Partial<DeviceDocument> & Pick<DeviceDocument, 'serial'>, user: Pick<UserDocument, 'email' | 'privilege'>) {
    device.using = !!device.owner &&
        (device.owner.email === user.email || user.privilege === 'admin')
    return device
},
applyOwnerOnlyInfo: function(device: Partial<DeviceDocument> & Pick<DeviceDocument, 'serial'>, user: Pick<UserDocument, 'email' | 'privilege'>, isGenerator = false) {
    if (!isGenerator) {
        if (device.owner && (device.owner.email === user.email || user.privilege === 'admin')) {
            // No-op
        }
        else {
            device.remoteConnect = false
            device.remoteConnectUrl = null
        }
    }
    else {
        device.remoteConnect = false
    }
},
normalize: function(device: Partial<DeviceDocument> & Pick<DeviceDocument, 'serial'>, user: Pick<UserDocument, 'email' | 'privilege'>, isGenerator = false) {
    datautil.applyData(device)
    datautil.applyBrowsers(device)
    datautil.applyOwner(device, user)
    datautil.applyOwnerOnlyInfo(device, user, isGenerator)
    if (!device.present) {
        device.owner = null
    }
    // Whether a device is held for its owner over a reboot is worth knowing; who it is held for
    // is not, so the claim itself does not leave the server
    if ('restoreOwner' in device) {
        device.claimed = isClaimLive(device, Date.now())
        delete device.restoreOwner
    }
}
})



// Only owner can see this information


export default datautil
