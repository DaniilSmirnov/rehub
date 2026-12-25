import syrup from '@devicefarmer/stf-syrup'
import wireutil from '../../../wire/util.js'
import { UpdateRemoteConnectUrl } from '../../../wire/wire.js'
import transport from '../support/transport.js'
import group from './group.js'

export default syrup.serial()
    .dependency(group)
    .dependency(transport)
    .define((options, group, transport) => {
        group.on('join', ({owner}) => {
            transport.send([owner.group, wireutil.pack(UpdateRemoteConnectUrl, {serial: options.serial})])
        })
    })
