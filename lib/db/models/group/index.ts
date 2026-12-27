import proxiedModel from '../../proxiedModel.js'
import { transactional } from '../../transaction.js'
import * as model from './model.js'

// Every group write is one transaction with what it entails: the device documents, the members,
// the schedule and the queued broadcasts
export default proxiedModel(transactional(model, [
    'addGroupUser',
    'addAdminsToGroup',
    'removeGroupUser',
    'addOriginGroupDevice',
    'removeOriginGroupDevice',
    'addGroupDevices',
    'removeGroupDevices',
    'createGroup',
    'createUserGroup',
    'updateGroupName',
    'updateDeviceOriginGroup',
    'updateUserGroup',
    'deleteUserGroup',
    'addGroupModerator',
    'removeGroupModerator',
]))
