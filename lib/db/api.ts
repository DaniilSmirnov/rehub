import AllModel from './models/all/index.js'
import DeviceModel from './models/device/index.js'
import GroupModel from './models/group/index.js'
import TeamModel from './models/team/index.js'
import UserModel from './models/user/index.js'

/**
 * @deprecated
 * Use specific model as a named export.
 */
export default {
    ...AllModel,
    ...GroupModel,
    ...TeamModel,
    ...UserModel,
    ...DeviceModel
}
