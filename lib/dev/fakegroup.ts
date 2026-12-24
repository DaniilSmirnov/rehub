import dbapi from '../db/api.js'
import db from '../db/index.js'
import * as apiutil from '../util/apiutil.js'
import { compactId } from '../util/id.js'
export const generate = function() {
    return db.connect().then(() =>
        dbapi.getRootGroup().then(function(rootGroup) {
            const now = Date.now()
            return dbapi.createUserGroup({
                name: 'fakegroup-' + compactId(),
                owner: {
                    email: rootGroup?.owner.email,
                    name: rootGroup?.owner.name
                },
                privilege: apiutil.ADMIN,
                class: apiutil.BOOKABLE,
                repetitions: 0,
                isActive: true,
                dates: apiutil.computeGroupDates({
                    start: new Date(now),
                    stop: new Date(now + apiutil.ONE_YEAR)
                }, apiutil.BOOKABLE, 0),
                duration: 0,
                state: apiutil.READY
            })
                .then(function(group) {
                    if (group && typeof group !== 'boolean') {
                        return group.id
                    }
                    throw new Error('Forbidden (groups number quota is reached)')
                })
        })
    )
}
