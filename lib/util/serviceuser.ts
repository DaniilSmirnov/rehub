import db from '../db/index.js'
import AllModel from '../db/models/all/index.js'
import UserModel from '../db/models/user/index.js'
import * as jwtutil from './jwtutil.js'
import util from 'util'
import {v4 as uuidv4} from 'uuid'
export const generate = async function(email, name, admin, secret) {
    await db.connect()

    const tokenTitle = 'serviceToken'
    let jwt = jwtutil.encode({
        payload: {
            email: email,
            name: name
        },
        secret: secret
    })
    let tokenId = util.format('%s-%s', uuidv4(), uuidv4()).replace(/-/g, '')
    return UserModel.createUser(email, name, '127.0.0.1').then(stats => {
        if (!stats.insertedId) {
            throw Error('User is not created in database. Check MongoDB logs')
        }
        const userInfo: {email: string, token?: string} = {
            email: email
        }
        return AllModel.saveUserAccessToken(email, {
            title: tokenTitle,
            id: tokenId,
            jwt: jwt
        }).then(() => {
            userInfo.token = jwt
            if (admin) {
                return UserModel.grantAdmin(email).then(() => {
                    return userInfo
                })
            }
            return userInfo
        })
    })
}
