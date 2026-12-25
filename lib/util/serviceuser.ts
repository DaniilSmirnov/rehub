import AllModel from '../db/models/all/index.js'
import UserModel from '../db/models/user/index.js'
import db from '../db/index.js'
import generateToken from '../units/api/helpers/generateToken.js'
export const generate = async function(email: string, name: string, admin: boolean, secret: string) {
    await db.connect()

    const tokenTitle = 'serviceToken'
    const {jwt, id: tokenId} = generateToken({email, name}, secret)
    return UserModel.createUser(email, name, '127.0.0.1').then(stats => {
        if (!stats.insertedId) {
            throw Error('User is not created in database. Check MongoDB logs')
        }
        let userInfo: {email: string; token?: string} = {
            email: email
        }
        return AllModel.saveUserAccessToken(email, {
            title: tokenTitle,
            expiresAt: null,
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
