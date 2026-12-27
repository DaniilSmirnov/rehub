import {
    expectFailure, expectFakeDevice, expectNoFields, expectSelectedFields, expectSuccess,
    expectValidationError, INVALID_FIELDS, SELECTED_FIELDS,
} from '../helpers/checks.ts'
import {expect, FAKE_DEVICES, FAKE_MODEL, test} from '../helpers/fixtures.ts'

const TARGETS = ['bookable', 'origin', undefined] as const
const fakeOnly = <T extends {model?: string}>(devices: T[]) => devices.filter(device => device.model === FAKE_MODEL)

test.describe('GET /devices @smoke', () => {
    for (const target of TARGETS) {
        test(`lists the fake devices (target=${target})`, async({admin}) => {
            const body = expectSuccess(await admin.GET('/devices', {params: {query: {target}}}), 200, 'Devices Information')
            const devices = fakeOnly(body.devices)
            expect(devices).toHaveLength(FAKE_DEVICES)
            devices.forEach(expectFakeDevice)
        })

        test(`ignores empty fields (target=${target})`, async({admin}) => {
            const body = expectSuccess(await admin.GET('/devices', {params: {query: {target, fields: ''}}}))
            const devices = fakeOnly(body.devices)
            expect(devices).toHaveLength(FAKE_DEVICES)
            devices.forEach(expectFakeDevice)
        })

        test(`returns the asked fields (target=${target})`, async({admin}) => {
            const body = expectSuccess(await admin.GET('/devices', {params: {query: {target, fields: SELECTED_FIELDS}}}))
            const devices = body.devices.filter(device => device.serial?.startsWith('fake-'))
            expect(devices.length).toBeGreaterThanOrEqual(FAKE_DEVICES)
            devices.forEach(expectSelectedFields)
        })

        test(`drops fields that do not exist (target=${target}) @regression`, async({admin}) => {
            const body = expectSuccess(await admin.GET('/devices', {params: {query: {target, fields: INVALID_FIELDS}}}))
            expect(body.devices.length).toBeGreaterThanOrEqual(FAKE_DEVICES)
            body.devices.forEach(expectNoFields)
        })
    }

    test('lists the standard and standardizable devices', async({admin, devicesSerial}) => {
        // Common is a bookable group: none of its devices are standard, all can become so
        const standard = expectSuccess(await admin.GET('/devices', {params: {query: {target: 'standard'}}}))
        expect(standard.devices.map(device => device.serial)).not.toContain(devicesSerial[0])
        const standardizable = expectSuccess(await admin.GET('/devices', {params: {query: {target: 'standardizable'}}}))
        expect(standardizable.devices.map(device => device.serial)).toEqual(expect.arrayContaining(devicesSerial))
    })

    test('refuses an unknown target @regression', async({admin}) => {
        expectValidationError(await admin.GET('/devices', {
            // Not one of the targets the spec lists, on purpose
            params: {query: {fields: 'present,', target: 'None' as 'user'}},
        }), 'target', 'must be equal to one of the allowed values')
    })
})

test.describe('GET /devices filters @smoke', () => {
    const serialsOf = (body: {devices: {serial?: string}[]}) => body.devices.map(device => device.serial).sort()

    test('returns only the asked serials', async({admin, devicesSerial}) => {
        const [first, second] = devicesSerial
        const one = expectSuccess(await admin.GET('/devices', {params: {query: {serial: first, fields: 'serial'}}}),
            200, 'Devices Information')
        expect(serialsOf(one)).toEqual([first])
        const two = expectSuccess(await admin.GET('/devices', {params: {query: {serial: `${first},${second},unknown`}}}))
        expect(serialsOf(two)).toEqual([first, second].sort())
        two.devices.forEach(expectFakeDevice)
    })

    test('filters by presence, readiness and owner', async({admin, devicesSerial}) => {
        // The fake devices are present, ready and free
        const query = {serial: devicesSerial.join(','), fields: 'serial'}
        const free = expectSuccess(await admin.GET('/devices', {params: {query: {...query, present: true, ready: true, owner: 'none'}}}))
        expect(serialsOf(free)).toEqual(devicesSerial)
        for (const filter of [{present: false}, {ready: false}, {owner: 'me'}, {owner: 'nobody@example.com'}]) {
            const body = expectSuccess(await admin.GET('/devices', {params: {query: {...query, ...filter}}}))
            expect(body.devices, JSON.stringify(filter)).toEqual([])
        }
    })

    test('filters by group, within each target', async({admin, devicesSerial, commonGroupId}) => {
        for (const target of TARGETS) {
            const body = expectSuccess(await admin.GET('/devices', {params: {query: {target, group: commonGroupId, fields: 'serial'}}}))
            expect(serialsOf(body), String(target)).toEqual(expect.arrayContaining(devicesSerial))
        }
        const none = expectSuccess(await admin.GET('/devices', {params: {query: {group: 'no-such-group', fields: 'serial'}}}))
        expect(none.devices).toEqual([])
    })

    test('refuses a bad filter @regression', async({admin}) => {
        expectFailure(await admin.GET('/devices', {params: {query: {serial: ','}}}), 400, 'Invalid serial')
        expectFailure(await admin.GET('/devices', {params: {query: {owner: ' '}}}), 400, 'Invalid owner')
        expectValidationError(await admin.GET('/devices', {params: {query: {group: ''}}}),
            'group', 'must NOT have fewer than 1 characters')
    })
})

test.describe('GET /devices/{serial} @smoke', () => {
    test('returns a device', async({admin, firstDeviceSerial}) => {
        const body = expectSuccess(await admin.GET('/devices/{serial}', {params: {path: {serial: firstDeviceSerial}}}),
            200, 'Device Information')
        expectFakeDevice(body.device)
    })

    test('ignores empty fields', async({admin, firstDeviceSerial}) => {
        const body = expectSuccess(await admin.GET('/devices/{serial}', {
            params: {path: {serial: firstDeviceSerial}, query: {fields: ''}},
        }))
        expectFakeDevice(body.device)
    })

    test('returns the asked fields', async({admin, firstDeviceSerial}) => {
        const body = expectSuccess(await admin.GET('/devices/{serial}', {
            params: {path: {serial: firstDeviceSerial}, query: {fields: SELECTED_FIELDS}},
        }))
        expectSelectedFields(body.device)
    })

    test('drops fields that do not exist @regression', async({admin, firstDeviceSerial}) => {
        const body = expectSuccess(await admin.GET('/devices/{serial}', {
            params: {path: {serial: firstDeviceSerial}, query: {fields: INVALID_FIELDS}},
        }))
        expectNoFields(body.device)
    })

    test('answers 404 for an unknown device @regression', async({admin}) => {
        expectFailure(await admin.GET('/devices/{serial}', {params: {path: {serial: 'no-such-device'}}}),
            404, 'Device not found')
    })
})

test.describe('Device information', () => {
    test('GET /devices/{serial}/size returns the display size', async({admin, firstDeviceSerial}) => {
        const {data, response} = await admin.GET('/devices/{serial}/size', {params: {path: {serial: firstDeviceSerial}}})
        expect(response.status).toBe(200)
        expect(data).toMatchObject({width: 1080, height: 1920, density: 3})
    })

    test('GET /devices/{serial}/size of an unknown device is empty', async({admin}) => {
        const {data, response} = await admin.GET('/devices/{serial}/size', {params: {path: {serial: 'no-such-device'}}})
        expect(response.status).toBe(200)
        expect(data).toEqual({height: 0, width: 0, scale: 0})
    })

    test('GET /devices/{serial}/owner returns the owner of its group', async({admin, firstDeviceSerial}) => {
        const {data, response} = await admin.GET('/devices/{serial}/owner', {params: {path: {serial: firstDeviceSerial}}})
        expect(response.status).toBe(200)
        expect(data).toMatchObject({email: 'administrator@fakedomain.com', name: 'administrator'})
    })

    test('GET /devices/{serial}/owner answers 404 for an unknown device', async({admin}) => {
        expectFailure(await admin.GET('/devices/{serial}/owner', {params: {path: {serial: 'no-such-device'}}}),
            404, 'Device not found')
    })

    test('GET /devices/{serial}/type of an Android device is null', async({admin, firstDeviceSerial}) => {
        const {data, response} = await admin.GET('/devices/{serial}/type', {params: {path: {serial: firstDeviceSerial}}})
        expect(response.status).toBe(200)
        // Only iOS devices report a type
        expect(data).toEqual({deviceType: null})
    })

    test('GET /devices/{serial}/type of an unknown device is null', async({admin}) => {
        const {data, response} = await admin.GET('/devices/{serial}/type', {params: {path: {serial: 'no-such-device'}}})
        expect(response.status).toBe(200)
        expect(data).toEqual({deviceType: null})
    })

    test('GET /devices/{serial}/groups lists the groups of a device', async({admin, firstDeviceSerial, groups}) => {
        const group = await groups.create()
        expectSuccess(await admin.PUT('/groups/{id}/devices/{serial}', {
            params: {path: {id: group.id, serial: firstDeviceSerial}},
        }))
        const body = expectSuccess(await admin.GET('/devices/{serial}/groups', {
            params: {path: {serial: firstDeviceSerial}, query: {fields: 'id,name,class'}},
        }), 200, 'Groups Information')
        expect(body.groups).toEqual(expect.arrayContaining([
            {id: group.id, name: group.name, class: 'once'},
            expect.objectContaining({name: 'Common', class: 'bookable'}),
        ]))
    })

    test('GET /devices/{serial}/bookings lists only transient groups', async({admin, firstDeviceSerial, groups}) => {
        const group = await groups.create()
        expectSuccess(await admin.PUT('/groups/{id}/devices/{serial}', {
            params: {path: {id: group.id, serial: firstDeviceSerial}},
        }))
        const body = expectSuccess(await admin.GET('/devices/{serial}/bookings', {
            params: {path: {serial: firstDeviceSerial}, query: {fields: 'id,class'}},
        }), 200, 'Bookings Information') as unknown as {bookings: {id: string; class: string}[]}
        expect(body.bookings).toEqual([{id: group.id, class: 'once'}])
    })

    for (const operation of ['groups', 'bookings'] as const) {
        test(`GET /devices/{serial}/${operation} answers 404 for an unknown device`, async({admin}) => {
            expectFailure(await admin.GET(`/devices/{serial}/${operation}`, {params: {path: {serial: 'no-such-device'}}}),
                404, 'Not Found (device)')
        })
    }

    test('GET /devices/adbRange returns the port range', async({admin}) => {
        const body = expectSuccess(await admin.GET('/devices/adbRange'), 200, 'Selected adb range')
        expect(body.adbRange).toBeTruthy()
    })

    test('GET /devices/{serial}/watch refuses a device not under automation', async({admin, firstDeviceSerial}) => {
        expectFailure(await admin.GET('/devices/{serial}/watch', {params: {path: {serial: firstDeviceSerial}}}),
            403, 'Forbidden (device is not under automation)')
        expectFailure(await admin.GET('/devices/{serial}/watch', {params: {path: {serial: 'no-such-device'}}}),
            404, 'Not Found (device)')
    })
})

test.describe('Device administration', () => {
    test('GET /devices/fake creates fake devices', async({admin, fakeDevices}) => {
        const [serial] = await fakeDevices.create(1)
        const body = expectSuccess(await admin.GET('/devices/{serial}', {params: {path: {serial}}}))
        expect(body.device).toMatchObject({serial, model: 'fake-device', platform: 'Android'})
    })

    test('PUT /devices/{serial} sets the note and the status', async({admin, fakeDevices}) => {
        const [serial] = await fakeDevices.create(1)
        expectSuccess(await admin.PUT('/devices/{serial}', {
            params: {path: {serial}},
            body: {note: 'Change battery', status: 'Disconnected'},
        }))
        const body = expectSuccess(await admin.GET('/devices/{serial}', {params: {path: {serial}}}))
        expect(body.device).toMatchObject({notes: 'Change battery', present: false})
    })

    test('PUT /devices/{serial} needs something to update', async({admin, fakeDevices}) => {
        const [serial] = await fakeDevices.create(1)
        expectFailure(await admin.PUT('/devices/{serial}', {params: {path: {serial}}, body: {}}),
            400, 'No content to update')
        expectFailure(await admin.PUT('/devices/{serial}', {params: {path: {serial: 'no-such-device'}}, body: {note: 'x'}}),
            404, 'Not Found (no-such-device)')
    })

    test('PUT /devices/{serial}/updateStorageInfo sets the place, storage and adb port', async({admin, fakeDevices}) => {
        const [serial] = await fakeDevices.create(1)
        expectSuccess(await admin.PUT('/devices/{serial}/updateStorageInfo', {
            params: {path: {serial}, query: {place: 'shelf 3', storageId: 'storage-1', adbPort: 7401}},
        }), 200, 'Device info updated')
        await expect.poll(async() => (await admin.GET('/devices/{serial}', {params: {path: {serial}}})).data?.device)
            .toMatchObject({place: 'shelf 3', storageId: 'storage-1', adbPort: 7401})
        expectFailure(await admin.PUT('/devices/{serial}/updateStorageInfo', {
            params: {path: {serial: 'no-such-device'}, query: {place: 'x'}},
        }), 400, 'Device is not exist')
    })

    test('PUT /devices/{serial}/adbPort gives the device a port', async({admin, fakeDevices}) => {
        const [serial] = await fakeDevices.create(1)
        const body = expectSuccess(await admin.PUT('/devices/{serial}/adbPort', {params: {path: {serial}}}),
            200, 'Adb port updated')
        expect(body.port).toEqual(expect.any(Number))
    })

    test('quarantines a device and releases it', async({admin, fakeDevices}) => {
        const [serial] = await fakeDevices.create(1)
        expectSuccess(await admin.PUT('/devices/{serial}/quarantine', {
            params: {path: {serial}},
            body: {reason: 'flaky USB'},
        }), 200, 'Device is in quarantine')
        const quarantined = expectSuccess(await admin.GET('/devices/{serial}', {params: {path: {serial}}}))
        expect(quarantined.device).toMatchObject({
            quarantine: {reason: 'flaky USB', manual: true, by: 'administrator@fakedomain.com'},
        })
        expectSuccess(await admin.DELETE('/devices/{serial}/quarantine', {params: {path: {serial}}}),
            200, 'Device is out of quarantine')
        const released = expectSuccess(await admin.GET('/devices/{serial}', {params: {path: {serial}}}))
        expect((released.device as {quarantine?: unknown}).quarantine ?? null).toBeNull()
    })

    test('quarantine answers 404 for an unknown device', async({admin}) => {
        expectFailure(await admin.PUT('/devices/{serial}/quarantine', {params: {path: {serial: 'no-such-device'}}, body: {}}),
            404, 'Not Found (device)')
        expectFailure(await admin.DELETE('/devices/{serial}/quarantine', {params: {path: {serial: 'no-such-device'}}}),
            404, 'Not Found (device)')
    })

    test('quarantine is for admins only', async({users, firstDeviceSerial}) => {
        const user = await users.service()
        expect((await user.api.PUT('/devices/{serial}/quarantine', {
            params: {path: {serial: firstDeviceSerial}},
            body: {},
        })).response.status).toBe(403)
    })

    test('DELETE /devices/{serial} deletes a device', async({admin, fakeDevices}) => {
        const [serial] = await fakeDevices.create(1)
        expectSuccess(await admin.DELETE('/devices/{serial}', {params: {path: {serial}}}), 200, 'Deleted (devices)')
        expectFailure(await admin.GET('/devices/{serial}', {params: {path: {serial}}}), 404)
        expectFailure(await admin.DELETE('/devices/{serial}', {params: {path: {serial}}}), 404, 'Not Found (devices)')
    })

    test('DELETE /devices deletes the listed devices', async({admin, fakeDevices}) => {
        const serials = await fakeDevices.create(2)
        expectSuccess(await admin.DELETE('/devices', {body: {serials: serials.join(',')}}), 200, 'Deleted (devices)')
        for (const serial of serials) {
            expectFailure(await admin.GET('/devices/{serial}', {params: {path: {serial}}}), 404)
        }
    })

    test('DELETE /devices keeps the devices that do not match the filters', async({admin, fakeDevices}) => {
        const [serial] = await fakeDevices.create(1)
        expectSuccess(await admin.DELETE('/devices', {
            params: {query: {present: false}},
            body: {serials: serial},
        }), 200, 'Unchanged (devices)')
        expectSuccess(await admin.GET('/devices/{serial}', {params: {path: {serial}}}))
    })
})
