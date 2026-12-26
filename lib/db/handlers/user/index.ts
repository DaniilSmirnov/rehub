import _ from 'lodash'
import { WithId } from 'mongodb'
import logger from '../../../util/logger.js'
import timeutil from '../../../util/timeutil.js'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import { UserDocument } from '../../documents.ts'
import * as outbox from '../../outbox.js'

// UserChange broadcasts go through the outbox: they leave once the write that caused them commits
// (inside a transaction), or right after it (a single-document write outside one).
class UserChangeHandler {
    log = logger.createLogger('change-handler-users')

    sendUserChange = async(user: WithId<UserDocument>|null, isAddedGroup: unknown, groups: unknown, action: unknown, targets: unknown) => {
        if (!user) {return}
        const publicUser = _.omit(_.cloneDeep(user), ['_id', 'ip', 'group', 'lastLoggedInAt', 'createdAt', 'forwards', 'acceptedPolicy'])
        const userField = {
            ...publicUser,
            groups: _.omit(publicUser.groups, ['lock', 'defaultGroupsDuration', 'defaultGroupsNumber', 'defaultGroupsRepetitions', 'repetitions'])
        }
        // UserChange is a broadcast-to-app: the proxy fans it out to all
        // registered broadcast receivers (websocket) for client-side filtering.
        return outbox.broadcast(
            wireutil.envelope(new wire.UserChangeMessage(
                userField
                , isAddedGroup
                , groups
                , action
                , targets
                , timeutil.now('nano')
            ))
        )
    }

    updateUserHandler = (oldUser: WithId<UserDocument>|null, newUser: WithId<UserDocument>|null) => {
        if (newUser === null && oldUser === null) {
            this.log.info('New user doc and old user doc is NULL')
            return false
        }
        const targets: string[] = []
        if (newUser?.groups && oldUser?.groups) {
            if (newUser.groups.quotas && oldUser.groups.quotas) {
                if (!_.isEqual(newUser.groups.quotas.allocated, oldUser.groups.quotas.allocated)) {
                    targets.push('settings')
                    targets.push('view')
                }
                else if (!_.isEqual(newUser.groups.quotas.consumed, oldUser.groups.quotas.consumed)) {
                    targets.push('view')
                }
                else if (newUser.groups.quotas.defaultGroupsNumber !==
                    oldUser.groups.quotas.defaultGroupsNumber ||
                    newUser.groups.quotas.defaultGroupsDuration !==
                    oldUser.groups.quotas.defaultGroupsDuration ||
                    newUser.groups.quotas.defaultGroupsRepetitions !==
                    oldUser.groups.quotas.defaultGroupsRepetitions ||
                    newUser.groups.quotas.repetitions !==
                    oldUser.groups.quotas.repetitions ||
                    !_.isEqual(newUser.groups.subscribed, oldUser.groups.subscribed)) {
                    targets.push('settings')
                }
            }
        }
        if (!_.isEqual(newUser?.settings?.alertMessage, oldUser?.settings?.alertMessage)) {
            targets.push('menu')
        }
        if (targets.length && newUser && oldUser) {
            // Kept sync for its callers: in a transaction the commit waits for the entry
            // (transaction.track), outside one the outbox logs a failure itself
            void this.sendUserChange(newUser, newUser.groups.subscribed.length > oldUser.groups.subscribed.length
                , _.xor(newUser.groups.subscribed, oldUser.groups.subscribed), 'updated', targets)
        }
        return !_.isEqual(newUser, oldUser)
    }

}

export default new UserChangeHandler()
