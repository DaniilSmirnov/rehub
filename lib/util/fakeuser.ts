import dbapi from '../db/api.js'
import { compactId } from './id.js'
export const generate = function() {
    const name = 'fakeuser-' + compactId()
    const email = name + '@openstf.com'
    return dbapi.createUser(email, name, '127.0.0.1').then(() => email)
}
