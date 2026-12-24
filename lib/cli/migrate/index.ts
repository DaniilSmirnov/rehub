/**
* Copyright 2019 contains code contributed by Orange SA, authors: Denis Barbaron - Licensed under the Apache license 2.0
**/
import Promise from 'bluebird'
import AllModel from '../../db/models/all/index.js'
import GroupModel from '../../db/models/group/index.js'
import db from '../../db/index.js'
import * as apiutil from '../../util/apiutil.js'
import logger from '../../util/logger.js'
const log = logger.createLogger('cli:migrate')


export const command = 'migrate'

export const describe = 'Migrates the database to the latest version.'

export const builder = function(yargs: import("yargs").Argv) {
    return yargs
}

export const handler = async function(): globalThis.Promise<void> {
     await (db.setup()
        .then(function() {
            return new Promise(function(resolve, reject) {
                setTimeout(function() {

                    return GroupModel.getGroupByIndex(apiutil.ROOT, 'privilege').then(async function(group) {
                        if (!group) {
                            const env = {
                                STF_ROOT_GROUP_NAME: 'Common',
                                STF_ADMIN_NAME: 'administrator',
                                STF_ADMIN_EMAIL: 'administrator@fakedomain.com'
                            }
                            for (const i of ['STF_ROOT_GROUP_NAME', 'STF_ADMIN_NAME', 'STF_ADMIN_EMAIL'] as const) {
                                if (process.env[i]) {
                                    env[i] = process.env[i] ?? env[i]
                                }
                            }
                            return AllModel.createBootStrap(env)
                        }
                        return group
                    })
                        .then(function() {
                            resolve(true)
                        })
                        .catch(function(err) {
                            reject(err)
                        })
                }, 1000)
            })
        })
        .catch(function(err) {
            log.fatal(`Migration had an error: ${err.stack}`)
            process.exit(1)
        })
        .finally(function() {
            process.exit(0)
        })); return
}

export * as default from './index.js'
