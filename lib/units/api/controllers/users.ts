import crypto from 'node:crypto'
import {errorStack as caughtErrorStack} from '../../../util/validation.js'
import {optionalNonnegativeNumber} from '../types.js'
import {requireString} from '../types.js'
import Promise from 'bluebird'
import { Response } from 'express'
import _ from 'lodash'
import { MongoServerError,WithId } from 'mongodb'
import { UserDocument } from '../../../db/documents.js'
import AllModel from '../../../db/models/all/index.js'
import GroupModel from '../../../db/models/group/index.js'
import UserModel from '../../../db/models/user/index.js'
import * as apiutil from '../../../util/apiutil.js'
import * as lockutil from '../../../util/lockutil.js'
import * as service from '../../../util/serviceuser.js'
import wireutil from '../../../wire/util.js'
import { DeleteUserMessage } from '../../../wire/wire.js'
import type { ApiRequest } from '../types.js'
import userapi from './user.js'

/* --------------------------------- PRIVATE FUNCTIONS --------------------------------------- */
function userApiWrapper(fn: import("../types.js").ApiHandler, req: ApiRequest, res: Response) {
    const email = req.params.email
    UserModel.loadUser(email).then(function(user) {
        if (!user) {
            apiutil.respond(res, 404, 'Not Found (user)')
        }
        else {
            req.user = user
            fn(req, res)
        }
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to wrap "%s": ', fn.name, err.stack)
        })
}
function getPublishedUser(user: WithId<UserDocument>, userEmail: string, adminEmail: string | undefined, fields: string | undefined) {
    let publishedUser: Partial<UserDocument> = apiutil.publishUser(user)
    if (userEmail !== adminEmail) {
        publishedUser = _.pick(user, 'email', 'name', 'privilege', 'groups.quotas')
    }
    if (fields) {
        publishedUser = _.pick(publishedUser, fields.split(','))
    }
    return publishedUser
}
async function removeUser(email: string, req: ApiRequest, res: Response) {
    const groupOwnerState = req.query.groupOwner
    const anyGroupOwnerState = typeof groupOwnerState === 'undefined'
    const lock: {user?: import('../../../db/documents.js').UserDocument; device?: import('../../../db/documents.js').DeviceDocument} = {}
    let deleted = false
    const user = await UserModel.loadUser(email)
    if (!user) {
        return 'not found'
    }

    async function removeGroupUser(owner: string, id: string) {
        const userGroup = await GroupModel.getUserGroup(owner, id)
        if (!userGroup) {
            return 'not found'
        }
        return owner === email ?
            GroupModel.deleteUserGroup(id) :
            GroupModel.removeGroupUser(id, email)
    }

    function deleteUserInDatabase() {
        return AllModel.removeUserAccessTokens(email).then(function() {
            return UserModel.deleteUser(email).then(function() {
                // Broadcast the deletion; the websocket unit disconnects the
                // affected user's sockets (it filters by email client-side).
                deleted = true
                req.options.transport.sendBroadcast(wireutil.pack(DeleteUserMessage, {email}))
                return 'deleted'
            })
        })
    }

    function computeUserGroupOwnership(groups: import('../../../db/documents.js').GroupDocument[] | null) {
        if (anyGroupOwnerState) {
            return Promise.resolve(true)
        }
        return Promise.map(groups || [], function(group) {
            if (!groupOwnerState && group.owner.email === email) {
                return Promise.reject('filtered')
            }
            return !groupOwnerState || group.owner.email === email
        })
            .then(function(results) {
                return _.without(results, false).length > 0
            })
            .catch(function(err) {
                if (err === 'filtered') {
                    return false
                }
                throw err
            })
    }

    if (req.user.email === email) {
        return Promise.resolve('forbidden')
    }
    return AllModel.lockUser(email).then(function(stats) {
        if (stats.modifiedCount === 0) {
            return apiutil.lightComputeStats(res, stats)
        }
        const user = lock.user = stats.changes[0].new_val
        return GroupModel.getGroupsByUser(user.email).then(function(groups) {
            return computeUserGroupOwnership(groups).then(function(doContinue) {
                if (!doContinue) {
                    return 'unchanged'
                }
                return Promise.each(groups || [], function(group) {
                    return removeGroupUser(group.owner.email, group.id)
                })
                    .then(function() {
                        return deleteUserInDatabase()
                    })
            })
        })
    })
        .finally(function() {
            // A deleted user has no lock left to release, and no document to release it on
            if (lock.user && !deleted) {
                return lockutil.unlockUser(lock)
            }
        })
}
function grantAdmin(req: ApiRequest, res: Response) {
    if (req.user.privilege !== apiutil.ADMIN) {
        return apiutil.respond(res, 403, 'Forbidden (user doesnt have admin privilege)')
    }
    return UserModel.grantAdmin(req.params.email).then((user) => {
        if (user) {

            return apiutil.respond(res, 200, 'Grant admin for user', {user: user})
        }
        else {
            apiutil.respond(res, 404, 'Not Found (user)')
        }
    })
        .catch((err: unknown) => apiutil.internalError(res, 'Failed to grant admin: ', caughtErrorStack(err)))
}
function revokeAdmin(req: ApiRequest, res: Response) {
    if (req.user.privilege !== apiutil.ADMIN) {
        return apiutil.respond(res, 403, 'Forbidden (user doesnt have admin privilege)')
    }
    return UserModel.revokeAdmin(req.params.email).then((user) => {
        if (user) {

            return apiutil.respond(res, 200, 'Revoke admin for user', {user: user})
        }
        else {
            apiutil.respond(res, 404, 'Not Found (user)')
        }
    })
        .catch((err: unknown) => apiutil.internalError(res, 'Failed to revoke admin: ', caughtErrorStack(err)))
}
function lockStfAdminUser(res: Response) {
    return AllModel.lockUser(apiutil.STF_ADMIN_EMAIL).then(function(stats) {
        if (stats.modifiedCount === 0) {
            apiutil.respond(res, 404, 'Not Found (administrator)')
            return null
        }
        return {user: stats.changes[0].new_val}
    })
}
async function updateUsersAlertMessage(req: ApiRequest, res: Response) {
    if (req.user.privilege !== apiutil.ADMIN) {
        return apiutil.respond(res, 403, 'Forbidden (user doesnt have admin privilege)')
    }
    const lock = await lockStfAdminUser(res)
    if (!lock) {return}
    return UserModel.updateUsersAlertMessage(req.body).then(function(stats) {
        if (stats.matchedCount > 0 && stats.modifiedCount === 0) {
            apiutil.respond(res, 200, 'Unchanged (users alert message)', {alertMessage: stats.newUser.settings.alertMessage})
        }
        else {
            apiutil.respond(res, 200, 'Updated (users alert message)', {alertMessage: stats.newUser.settings.alertMessage})
        }
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to update users alert message: ', err.stack)
        })
        .catch(function(err) {
            if (err !== 'busy') {
                throw err
            }
        })
        .finally(function() {
            if (lock) {
                return lockutil.unlockUser(lock)
            }
        })
}

/* --------------------------------- PUBLIC FUNCTIONS --------------------------------------- */
function getUserInfo(req: ApiRequest, email: string) {
    const fields = req.query.fields
    return UserModel.loadUser(email).then(async function(user) {
        if (user) {
            return GroupModel.getRootGroup().then(function(group) {
                return getPublishedUser(user, req.user.email, group?.owner?.email, fields)
            })
        }
        return false
    })
}
function getUsersAlertMessage(req: ApiRequest, res: Response) {
    const fields = req.query.fields
    return UserModel.loadUser(apiutil.STF_ADMIN_EMAIL).then(async function(user) {
        if (user?.settings?.alertMessage === undefined) {
            const lock = await lockStfAdminUser(res)
            if (!lock) {return}
            const alertMessage = {
                activation: 'False',
                data: '*** this site is currently under maintenance, please wait ***',
                level: 'Critical'
            }
            return UserModel.updateUsersAlertMessage(alertMessage).then(function(stats) {
                if (stats.modifiedCount === 1) {
                    return stats.newUser.settings.alertMessage
                }
                throw new Error('Failed to initialize users alert message')
            })
                .finally(function() {
                    if (lock) {
                return lockutil.unlockUser(lock)
            }
                })
        }
        return user?.settings?.alertMessage
    })
        .then(function(alertMessage) {
            if (fields) {
                return _.pick(alertMessage, fields.split(','))
            }
            else {
                return alertMessage
            }
        })
        .then(function(alertMessage) {
            apiutil.respond(res, 200, 'Users Alert Message', {alertMessage: alertMessage})
        })
        .catch(function(err) {
            if (err !== 'busy') {
                apiutil.internalError(res, 'Failed to get users alert message: ', err.stack)
            }
        })
}
function updateUserGroupsQuotas(req: ApiRequest, res: Response) {
    const email = req.params.email
    const duration = optionalNonnegativeNumber(req.query.duration, 'duration')
    const number = optionalNonnegativeNumber(req.query.number, 'number')
    const repetitions = optionalNonnegativeNumber(req.query.repetitions, 'repetitions')
    const lock: {user?: import('../../../db/documents.js').UserDocument; device?: import('../../../db/documents.js').DeviceDocument} = {}

    return UserModel.loadUser(email).then(function(user) {
        if (user) {
            return lockutil.lockUser(email, res, lock).then(async function(lockingSuccessed) {
                if (lockingSuccessed) {
                    return UserModel.updateUserGroupsQuotas(email, duration, number, repetitions)
                        .then(function(stats) {
                            if (stats.modifiedCount > 0) {
                                return apiutil.respond(res, 200, 'Updated (user quotas)', {
                                    user: apiutil.publishUser(stats.newUser)
                                })
                            }
                            if (lock.user && (duration === undefined || duration === lock.user.groups.quotas.allocated.duration) &&
                                (number === undefined || number === lock.user.groups.quotas.allocated.number) &&
                                (repetitions === undefined || repetitions === lock.user.groups.quotas.repetitions)) {
                                return apiutil.respond(res, 200, 'Unchanged (user quotas)', {user: {}})
                            }
                            return apiutil.respond(res, 400, 'Bad Request (quotas must be >= actual consumed resources)')
                        })
                }
                return false
            })
                .catch(function(err) {
                    apiutil.internalError(res, 'Failed to update user groups quotas: ', err.stack)
                })
                .finally(function() {
                    if (lock) {
                return lockutil.unlockUser(lock)
            }
                })
        }
        else {
            apiutil.respond(res, 404, 'Unknown user')
        }
    })
        .catch((err: unknown) => apiutil.internalError(res, 'Failed to update user groups quotas: ', caughtErrorStack(err)))
}
function updateDefaultUserGroupsQuotas(req: ApiRequest, res: Response) {
    const duration = optionalNonnegativeNumber(req.query.duration, 'duration')
    const number = optionalNonnegativeNumber(req.query.number, 'number')
    const repetitions = optionalNonnegativeNumber(req.query.repetitions, 'repetitions')
    const lock: {user?: import('../../../db/documents.js').UserDocument; device?: import('../../../db/documents.js').DeviceDocument} = {}
    return lockutil.lockUser(req.user.email, res, lock).then(async function(lockingSuccessed) {
        if (lockingSuccessed) {
            return UserModel.updateDefaultUserGroupsQuotas(req.user.email, duration, number, repetitions)
                .then(function(stats) {
                    if (stats.modifiedCount > 0) {
                        return apiutil.respond(res, 200, 'Updated (user default quotas)', {
                            user: apiutil.publishUser(stats.newUser)
                        })
                    }
                    return apiutil.respond(res, 200, 'Unchanged (user default quotas)', {user: {}})
                })
        }
        return false
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to update default user groups quotas: ', err.stack)
        })
        .finally(function() {
            if (lock) {
                return lockutil.unlockUser(lock)
            }
        })
}
function getUserByEmail(req: ApiRequest, res: Response) {
    const email = req.params.email
    getUserInfo(req, email).then(function(user) {
        if (user) {
            apiutil.respond(res, 200, 'User Information', {user: user})
        }
        else {
            apiutil.respond(res, 404, 'Not Found (user)')
        }
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to get user: ', err.stack)
        })
}
function getUsers(req: ApiRequest, res: Response) {
    const fields = req.query.fields
    UserModel.getUsers().then(function(users) {
        return GroupModel.getRootGroup().then(function(group) {
            apiutil.respond(res, 200, 'Users Information', {
                users: users.map(function(user) {
                    return getPublishedUser(user, req.user.email, group?.owner?.email, fields)
                })
            })
        })
    })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to get users: ', err.stack)
        })
}
function createUser(req: ApiRequest, res: Response) {
    const email = req.params.email
    const name = requireString(req.query.name, 'name')
    UserModel.createUser(email, name, req.user.ip).then(function(stats) {
        apiutil.respond(res, 201, 'Created (user)', {
            user: apiutil.publishUser(stats.changes[0].new_val)
        })
    })
        .catch(function(err) {
            if (err instanceof MongoServerError && err.message.includes('duplicate key error collection')) {
                return apiutil.respond(res, 400, 'Bad request (user already exists)')
            }
            else {
                return apiutil.internalError(res, 'Failed to create user: ', err.stack)
            }
        })
}
const sameSecret = (given: string, expected: string) => {
    const a = crypto.createHash('sha256').update(given).digest()
    const b = crypto.createHash('sha256').update(expected).digest()
    return crypto.timingSafeEqual(a, b)
}
function createServiceUser(req: ApiRequest, res: Response) {
    if (req.user.privilege !== apiutil.ADMIN) {
        return apiutil.respond(res, 403, 'Forbidden (user doesnt have admin privilege)')
        return
    }
    const email = req.params.email
    const name = requireString(req.query.name, 'name')
    // The token is signed with the server's secret; a secret sent in the query string is
    // deprecated (it ends up in logs) and only checked, so a wrong one still fails loudly
    const given = req.query.secret
    if (given !== undefined && !sameSecret(String(given), req.options.secret)) {
        return apiutil.respond(res, 400, 'Bad Request (secret does not match the server secret)')
    }
    const admin = req.query.admin === true || req.query.admin === 'true'
    service.generate(email, name, admin, req.options.secret).then(function(serviceUserInfo) {
        return apiutil.respond(res, 201, 'Created (service user)', {
            serviceUserInfo: apiutil.publishUser(serviceUserInfo)
        })
    }).catch(function(err) {
        if (err instanceof MongoServerError && err.message.includes('duplicate key error collection')) {
            return apiutil.respond(res, 400, 'Bad request (user already exists)')
        }
        else {
            return apiutil.internalError(res, 'Failed to create service user: ', err.stack)
        }
    })
}
function deleteUsers(req: ApiRequest, res: Response) {
    const emails = apiutil.getBodyParameter(req.body, 'emails')
    const target = apiutil.getQueryParameter(req.query.redirected) ? 'user' : 'users'
    function removeUsers(emails: Iterable<string>) {
        let results: unknown[] = []
        return Promise.each(emails, function(email: string) {
            return removeUser(email, req, res).then(function(result) {
                results.push(result)
            })
        })
            .then(function() {
                results = _.without(results, 'unchanged')
                if (!results.length) {
                    return apiutil.respond(res, 200, `Unchanged (${target})`)
                }
                results = _.without(results, 'not found')
                if (!results.length) {
                    return apiutil.respond(res, 404, `Not Found (${target})`)
                }
                results = _.without(results, 'forbidden')
                if (!results.length) {
                    return apiutil.respond(res, 403, `Forbidden (${target})`)
                }
                return apiutil.respond(res, 200, `Deleted (${target})`)
            })
            .catch(function(err) {
                if (err !== 'busy') {
                    throw err
                }
            })
    }
    (function() {
        if (typeof emails === 'undefined') {
            return UserModel.getEmails().then(function(emails) {
                return removeUsers(emails.map(user => user.email))
            })
        }
        else {
            return removeUsers(_.without(emails.split(','), ''))
        }
    })()
        .catch(function(err) {
            apiutil.internalError(res, `Failed to delete ${target}: `, err instanceof Error ? err.stack : err)
        })
}
function deleteUser(req: ApiRequest, res: Response) {
    apiutil.redirectApiWrapper('email', deleteUsers, req, res)
}
function createUserAccessToken(req: ApiRequest, res: Response) {
    userApiWrapper(userapi.createAccessToken, req, res)
}
function deleteUserAccessToken(req: ApiRequest, res: Response) {
    userApiWrapper(userapi.deleteAccessToken, req, res)
}
function deleteUserAccessTokens(req: ApiRequest, res: Response) {
    userApiWrapper(userapi.deleteAccessTokens, req, res)
}
function getUserAccessToken(req: ApiRequest, res: Response) {
    userApiWrapper(userapi.getAccessToken, req, res)
}
function getUserAccessTokens(req: ApiRequest, res: Response) {
    userApiWrapper(userapi.getUserAccessTokens, req, res)
}
function getUserDevices(req: ApiRequest, res: Response) {
    userApiWrapper(userapi.getUserDevices, req, res)
}
function getUserDevice(req: ApiRequest, res: Response) {
    userApiWrapper(userapi.getUserDeviceBySerial, req, res)
}
function addUserDevice(req: ApiRequest, res: Response) {
    userApiWrapper(userapi.addUserDevice, req, res)
}
function deleteUserDevice(req: ApiRequest, res: Response) {
    userApiWrapper(userapi.deleteUserDeviceBySerial, req, res)
}
function remoteConnectUserDevice(req: ApiRequest, res: Response) {
    userApiWrapper(userapi.remoteConnectUserDeviceBySerial, req, res)
}
function remoteDisconnectUserDevice(req: ApiRequest, res: Response) {
    userApiWrapper(userapi.remoteDisconnectUserDeviceBySerial, req, res)
}
function deleteUserDeviceBySerial(req: ApiRequest, res: Response) {
    userApiWrapper(userapi.deleteUserDeviceBySerial, req, res)
}
export { addUserDevice as addUserDeviceV3,createServiceUser,createUser,createUserAccessToken,deleteUser,deleteUserAccessToken,deleteUserAccessTokens,deleteUserDevice,deleteUserDeviceBySerial,deleteUsers,getUserAccessToken,getUserAccessTokens as getUserAccessTokensV2,getUserByEmail,getUserDevice,getUserDevices as getUserDevicesV2,getUserInfo,getUsers,getUsersAlertMessage,grantAdmin,remoteConnectUserDevice,remoteDisconnectUserDevice,revokeAdmin,updateDefaultUserGroupsQuotas,updateUserGroupsQuotas,updateUsersAlertMessage }
export default {
    updateUserGroupsQuotas: updateUserGroupsQuotas,
    updateDefaultUserGroupsQuotas: updateDefaultUserGroupsQuotas,
    getUsers: getUsers,
    getUsersAlertMessage: getUsersAlertMessage,
    updateUsersAlertMessage: updateUsersAlertMessage,
    getUserByEmail: getUserByEmail,
    getUserInfo: getUserInfo,
    createUser: createUser,
    createServiceUser: createServiceUser,
    deleteUser: deleteUser,
    deleteUsers: deleteUsers,
    createUserAccessToken: createUserAccessToken,
    deleteUserAccessToken: deleteUserAccessToken,
    deleteUserAccessTokens: deleteUserAccessTokens,
    getUserAccessTokensV2: getUserAccessTokens,
    getUserAccessToken: getUserAccessToken,
    getUserDevicesV2: getUserDevices,
    getUserDevice: getUserDevice,
    addUserDeviceV3: addUserDevice,
    deleteUserDevice: deleteUserDevice,
    remoteConnectUserDevice: remoteConnectUserDevice,
    remoteDisconnectUserDevice: remoteDisconnectUserDevice,
    grantAdmin: grantAdmin,
    revokeAdmin: revokeAdmin,
    deleteUserDeviceBySerial: deleteUserDeviceBySerial
}
