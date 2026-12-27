import proxiedModel from '../../proxiedModel.js'
import { transactional } from '../../transaction.js'
import * as model from './model.js'

// Writes that publish a UserChange queue it in the same transaction
export default proxiedModel(transactional(model, [
    'createUser',
    'saveUserAfterLogin',
    'updateUsersAlertMessage',
    'updateUserSettings',
    'reserveUserGroupInstance',
    'releaseUserGroupInstance',
    'updateUserGroupDuration',
    'updateUserGroupsQuotas',
    'updateDefaultUserGroupsQuotas',
    'deleteUser',
]))
