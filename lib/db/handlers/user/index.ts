import _ from 'lodash'
import { WithId } from 'mongodb'
import logger from '../../../util/logger.js'
import timeutil from '../../../util/timeutil.js'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import { UserDocument } from '../../documents.ts'

class UserChangeHandler {
    declare transport: import('../../../wire/app-transport.js').AppTransport


    isPrepared = false
    log = logger.createLogger('change-handler-users')

    /** @param {import('../../../wire/app-transport.js').AppTransport} transport */
    init(transport: import('../../../wire/app-transport.js').AppTransport) {
        this.transport = transport
        this.isPrepared = !!this.transport
    }

    sendUserChange = (user: WithId<UserDocument>|null, isAddedGroup: unknown, groups: unknown, action: unknown, targets: unknown) => {
        if (!user) {return}
        const publicUser = _.omit(_.cloneDeep(user), ['_id', 'ip', 'group', 'lastLoggedInAt', 'createdAt', 'forwards', 'acceptedPolicy'])
        const userField = {
            ...publicUser,
            groups: _.omit(publicUser.groups, ['lock', 'defaultGroupsDuration', 'defaultGroupsNumber', 'defaultGroupsRepetitions', 'repetitions'])
        }
        // UserChange is a broadcast-to-app: the proxy fans it out to all
        // registered broadcast receivers (websocket) for client-side filtering.
        this.transport.sendBroadcast(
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
            this.sendUserChange(newUser, newUser.groups.subscribed.length > oldUser.groups.subscribed.length
                , _.xor(newUser.groups.subscribed, oldUser.groups.subscribed), 'updated', targets)
        }
        return !_.isEqual(newUser, oldUser)
    }

}

// Proxy that no-ops all methods if the handler was not initialized,
// preventing errors when units use the db module without transport.
/** @type {UserChangeHandler} */
export default new Proxy(new UserChangeHandler(), {

    /** @param {string} prop */
    get(target, prop: string) {
        if (target.isPrepared || prop === 'init' || typeof Reflect.get(target, prop) !== 'function') {
            return Reflect.get(target, prop)
        }

        return () => {}
    }
})
