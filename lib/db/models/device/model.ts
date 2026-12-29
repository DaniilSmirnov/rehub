/* *
 * Copyright 2025 contains code contributed by V Kontakte LLC - Licensed under the Apache license 2.0
 * */
import logger from '../../../util/logger.js'
import db from '../../index.js'
import { withDeviceChanges } from '../../device-changes.js'

const log = logger.createLogger('dbapi:device')

/*
===========================================================
==================== without change DB ====================
===========================================================
*/

// dbapi.loadUserDevices = function(email) {
export const loadUserDevices = function(email: string) {
    return db.users.findOne({email: email}).then(user => {
        let userGroups = user?.groups.subscribed
        return db.devices.find(
            {
                'owner.email': email,
                present: true,
                'group.id': {$in: userGroups}
            }
        ).toArray()
    })
}

// dbapi.loadPresentDevices = function() {
export const loadPresentDevices = function() {
    return db.devices.find({present: true}).toArray()
}

export const loadDevicesPresentBefore = function(date: number | Date) {
    return db.devices.find(
        {
            present: true,
            presenceChangedAt: {$lt: date}
        }
    ).project({serial: 1, 'provider.name': 1}).toArray()
}

export const loadDeviceBySerial = function(serial: string) {
    return db.devices.findOne({serial})
}

export const loadAdbPort = function(providerName: string, serial: string) {
    return db.devices.findOne({serial, 'provider.name': providerName}, {projection: {_id: 0, adbPort: 1}})
}

// dbapi.loadDevicesBySerials = function(serials) {
export const loadDevicesBySerials = function(serials: string[]) {
    return db.devices.find({serial: {$in: serials}}).toArray()
}

// dbapi.getDevicesCount = function() {
export const getDevicesCount = function() {
    return db.devices.countDocuments()
}

// dbapi.getOfflineDevicesCount = function() {
export const getOfflineDevicesCount = function() {
    return db.devices.countDocuments(
        {
            present: false
        }
    )
}

// dbapi.getOfflineDevices = function() {
export const getOfflineDevices = function() {
    return db.devices.find(
        {present: false},

        {projection: {_id: 0, 'provider.name': 1}}
    ).toArray()
}

// dbapi.getAllocatedAdbPorts = function() {
export const getAllocatedAdbPorts = function() {

    return db.devices.find({}, {projection: {adbPort: 1, _id: 0}}).toArray().then(ports => {
        let result: number[] = []
        ports.forEach((port) => {
            if (port.adbPort) {
                let portNum
                if (typeof port.adbPort === 'string') {
                    portNum = parseInt(port.adbPort.replace(/["']/g, ''), 10)
                }
                else {
                    portNum = port.adbPort
                }
                result.push(portNum)
            }
        })
        return result.sort((a, b) => a - b)
    })
}

// dbapi.getDeviceDisplaySize = function(serial) {
export const getDeviceDisplaySize = function(serial: string) {
    return db.devices.findOne({serial: serial})
        .then(result => {
            return result?.display
        })
}

// dbapi.getDeviceType = function(serial) {
export const getDeviceType = function(serial: string) {
    return db.devices.findOne({serial: serial})
        .then(result => {
            return result?.deviceType
        })
}

export const getDeadDevice = function(time = 60_000) {
    return db.devices.find(
        {
            present: false,
            presenceChangedAt: {$lt: new Date(Date.now() - time)}
        }
    ).project({serial: 1, present: 1, presenceChangedAt: 1}).toArray()
}

// dbapi.generateIndexes = function() {
export const generateIndexes = function() {
    return Promise.all([
        db.devices.createIndex({serial: -1}).then((result) => {
            log.info('Created indexes with result - ' + result)
        }),
        // Backs the presence-by-age queries (getDeadDevice, loadDevicesPresentBefore),
        // which would otherwise be collection scans.
        db.devices.createIndex({present: 1, presenceChangedAt: 1}).then((result) => {
            log.info('Created presence indexes with result - ' + result)
        }),
    ])
}

/*
====================================================================
==================== changing DB - use handlers ====================
====================================================================
*/


// dbapi.deleteDevice = function(serial) {
// Publishes the removal and releases the device from its user (device-changes.ts)
export const deleteDevice = function(serial: string) {
    return withDeviceChanges(serial, () => db.devices.deleteOne({serial: serial}))
}

/*
====================================================
==================== deprecated ====================
====================================================
*/

