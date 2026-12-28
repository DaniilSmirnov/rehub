# rehub API

## Overview

The rehub API is a REST API (`/api/v1`) to find, take and release devices, run autotests, manage groups, teams and users, and read usage statistics and the audit log. It is described by an OpenAPI (Swagger) spec, [`lib/units/api/swagger/api_v1.yaml`](../lib/units/api/swagger/api_v1.yaml), which every instance also serves at `/api/v1/swagger.json`. Ready-made Python (`rehub-client`) and TypeScript (`@daniilsmirnov/rehub-client`) clients are generated from it and published with every release: see [clients/README.md](../clients/README.md). For other languages any OpenAPI generator makes a client from the spec.

## Swagger documentation

Swagger documentation for the API is available [here](https://daniilsmirnov.github.io/devicehub-swagger-ui/).

## APIs

- [Authentication](#authentication)
- [Devices](#devices)
- [User](#user)
- [Endpoint index](#endpoint-index): every endpoint of the spec

A few [examples](#examples) are also provided. For test runs see [HowToUseForAutotests.md](howto/HowToUseForAutotests.md) and the [Appium hub](APPIUM_HUB.md).

### Authentication

The API takes a Bearer access token. Create one in the UI under **Settings → Keys**. Don't forget to save this token somewhere, you will not be able to see it again.

### Token scopes

A token can be limited when it is created (the **Access scope** field in the UI, or `?scope=` on `POST /user/accessTokens`):

| Scope | What it allows |
|---|---|
| `full` (default) | Everything the user can do. Tokens created before scopes existed are `full`. |
| `devices` | Device and autotest endpoints, `GET /user`, `/user/devices/*` and the websocket. Admin endpoints are denied, even for an admin user. |
| `read` | `GET` requests only. No websocket. |

A non-`full` token can never create, list or delete access tokens. A denied request gets `403`.

The access token must be included in every request.

Using cURL:

```bash
curl -H "Authorization: Bearer YOUR-TOKEN-HERE" https://rehub.example.com/api/v1/user
```

Using Node.js:

```js

var Swagger = require('swagger-client');

var SWAGGER_URL = 'https://rehub.example.com/api/v1/swagger.json';
var AUTH_TOKEN  = 'xx-xxxx-xx';

// Without Promise
var client = new Swagger({
  url: SWAGGER_URL
, authorizations: {
    accessTokenAuth: new Swagger.ApiKeyAuthorization('Authorization', 'Bearer ' + AUTH_TOKEN, 'header')
  }
, success: function() {
    client.user.getUser(function(user) {
      console.log(user.obj)
    })
 }
});

// Using Promise
var clientWithPromise = new Swagger({
  url: SWAGGER_URL
, usePromise: true
, authorizations: {
    accessTokenAuth: new Swagger.ApiKeyAuthorization('Authorization', 'Bearer ' + AUTH_TOKEN, 'header')
  }
})

clientWithPromise.then(function(api) {
  api.user.getUser()
    .then(function(res) {
      console.log(res.obj.user.email)
      // vishal@example.com
    })
})
```

### Pretty printing output

Please use [jq](https://stedolan.github.io/jq/manual/) for pretty printing. It's very easy to use:

```sh
curl -H "Authorization: Bearer YOUR-TOKEN-HERE" https://rehub.example.com/api/v1/devices | jq .
```

It also provides much more complex patterns for retrieving and/or filtering data.

### Devices

#### GET /devices

List **all** rehub devices (including disconnected or otherwise inaccessible devices).

```bash
GET /api/v1/devices
```

Using cURL:

```bash
curl -H "Authorization: Bearer YOUR-TOKEN-HERE" https://rehub.example.com/api/v1/devices
```

Ask the server for the devices you need instead of filtering the whole list on the client.
These query parameters narrow the list down; a device must match all of them:

| Parameter | Value |
|-----------|-------|
| `serial`  | A comma separated list of serials |
| `present` | `true` for connected devices, `false` for disconnected ones |
| `ready`   | `true` for ready devices, `false` for the others |
| `owner`   | An email, `me` for the devices you use, `none` for the devices nobody uses |
| `group`   | A group id: devices of this group, by their current group or their origin group |

```bash
# Free devices you could take right now, serials only
curl -H "Authorization: Bearer YOUR-TOKEN-HERE" \
  "https://rehub.example.com/api/v1/devices?present=true&ready=true&owner=none&fields=serial"
```

Using Node.js:

```js
clientWithPromise.then(function(api) {
  api.devices.getDevices()
    .then(function(res) {
      console.log(res.obj.devices.length)
      // 50
    })
})

// OR
clientWithPromise.then(function(api) {
  api.devices.getDevices({fields: 'serial,using,ready'})
    .then(function(res) {
      console.log(res.obj.devices)
      // [ { serial: 'xxxx', using: false, ready: true },
      //   { serial: 'yyyy', using: false, ready: true }]
    })
})
```

#### GET /devices/{serial}

Returns information about a specific device.

```bash
GET /api/v1/devices/{serial}
```

Using cURL:

```bash
curl -H "Authorization: Bearer YOUR-TOKEN-HERE" https://rehub.example.com/api/v1/devices/xxxxxxxxx
```

Using Node.js:

```js
clientWithPromise.then(function(api) {
  api.devices.getDeviceBySerial({serial: 'xxxx'})
    .then(function(res) {
      console.log(res.obj.device.serial)
      // xxxx
    })
})

// OR
clientWithPromise.then(function(api) {
  api.devices.getDeviceBySerial({serial: 'xxxx', fields: 'serial,using,ready'})
    .then(function(res) {
      console.log(res.obj.device)
      // { serial: 'xxxx', using: false, ready: true }
    })
})
```

#### PUT /devices/{serial}

Adds device information.

```bash
PUT /api/v1/devices/{serial}
```

Using cURL:

```bash
curl -X PUT --data '{"device":{"note": "Change battery", "status": "Disconnected"}}' -H "Authorization: Bearer YOUR-TOKEN-HERE" https://rehub.example.com/api/v1/devices/xxxxxxxxx
```

Using Node.js:

```js
clientWithPromise.then(function(api) {
  api.devices.putDeviceBySerial({"device":{"note": "Change battery", "status": "Disconnected"}})
    .then(function(res) {
      // xxxx
    })
})

// OR
clientWithPromise.then(function(api) {
  api.devices.putDeviceBySerial({"device":{"note": "Change battery"}})
    .then(function(res) {
      // xxxx
    })
})
```

### User

#### GET /user

Returns information about yourself (the authenticated user).

```bash
GET /api/v1/user
```

Using cURL:

```bash
curl -H "Authorization: Bearer YOUR-TOKEN-HERE" https://rehub.example.com/api/v1/user
```

Using Node.js:

```js
clientWithPromise.then(function(api) {
  api.user.getUser()
    .then(function(res) {
      console.log(res.obj.user.email)
      // vishal@example.com
    })
})
```

#### GET /user/devices

Returns a list of devices currently being used by the authenticated user.

```bash
GET /api/v1/user/devices
```

Using cURL:

```bash
curl -H "Authorization: Bearer YOUR-TOKEN-HERE" https://rehub.example.com/api/v1/user/devices
```

Using Node.js:

```js
clientWithPromise.then(function(api) {
  api.user.getUserDevices()
    .then(function(res) {
      console.log(res.obj.devices.length)
      // 1
    })
})

// OR
clientWithPromise.then(function(api) {
  api.user.getUserDevices({fields: 'serial,using,ready'})
    .then(function(res) {
      console.log(res.obj.devices)
      // [ { serial: 'xxxx', using: true, ready: true } ]
    })
})
```

#### POST /user/devices

Attempts to add a device under the authenticated user's control. This is analogous to pressing "Use" in the UI.

```bash
POST /api/v1/user/devices
```

Using cURL:

```bash
curl -X POST --header "Content-Type: application/json" --data '{"serial":"EP7351U3WQ"}' -H "Authorization: Bearer YOUR-TOKEN-HERE" https://rehub.example.com/api/v1/user/devices
```

Using Node.js:

```js
var device = {serial: 'yyyy', timeout: 900000 }

clientWithPromise.then(function(api) {
  return api.user.addUserDevice({device: device})
    .then(function(res) {
      console.log(res.obj)
      // { success: true, description: 'Device successfully added' }
    })
})
.catch(function(err) {
  console.log(err)
})
```

#### DELETE /user/devices/{serial}

Removes a device from the authenticated user's device list. This is analogous to pressing "Stop using" in the UI.

```bash
DELETE /api/v1/user/devices/{serial}
```

Using cURL:

```bash
curl -X DELETE -H "Authorization: Bearer YOUR-TOKEN-HERE" https://rehub.example.com/api/v1/user/devices/{serial}
```

Using Node.js:

```js
clientWithPromise.then(function(api) {
  return api.user.deleteUserDeviceBySerial({serial: 'yyyy'})
    .then(function(res) {
      console.log(res.obj)
      // { success: true, description: 'Device successfully removed' }
    })
})
.catch(function(err) {
  console.log(err)
})
```

#### POST /user/devices/{serial}/remoteConnect

Allows you to retrieve the remote debug URL (i.e. an `adb connect`able address) for a device the authenticated user controls.

_Note that if you haven't added your ADB key to rehub yet, the device may be in unauthorized state after connecting to it for the first time. We recommend you make sure your ADB key has already been set up properly before you start using this API. You can add your ADB key from the settings page, or by connecting to a device you're actively using in the UI and responding to the dialog that appears._

```bash
POST /api/v1/user/devices/{serial}/remoteConnect
```

Using cURL:

```bash
curl -X POST -H "Authorization: Bearer YOUR-TOKEN-HERE" https://rehub.example.com/api/v1/user/devices/{serial}/remoteConnect
```

Using Node.js:

```js
clientWithPromise.then(function(api) {
  return api.user.remoteConnectUserDeviceBySerial({serial: 'CB5125LBYM'})
    .then(function(res) {
      console.log(res.obj.remoteConnectUrl)
      // $PROVIDER_IP:16829
    })
})
.catch(function(err) {
  console.log(err)
  // {"success":false,
  //  "description":"Device is not owned by you or is not available"}' }
})
```

#### DELETE /user/devices/{serial}/remoteConnect

Disconnect a remote debugging session.

```bash
DELETE /api/v1/user/devices/{serial}/remoteConnect
```

Using cURL:

```bash
curl -X DELETE -H "Authorization: Bearer YOUR-TOKEN-HERE" https://rehub.example.com/api/v1/user/devices/{serial}/remoteConnect
```

Using Node.js:

```js
clientWithPromise.then(function(api) {
  return api.user.remoteDisconnectUserDeviceBySerial({serial: 'CB5125LBYM'})
    .then(function(res) {
      console.log(res.obj)
      // { success: true,
    //     description: 'Device remote disconnected successfully' }
    })
})
.catch(function(err) {
  console.log(err)
  // {"success":false,"description":"Device is not owned by you or is not available"}
})
```

## Examples

### Using Shell

#### Dependencies
- [jq](https://stedolan.github.io/jq/)

```bash
#!/usr/bin/env bash

set -euxo pipefail

if [ "$DEVICE_SERIAL" == "" ]; then
    echo "Please specify device serial using ENV['DEVICE_SERIAL']"
    exit 1
fi

if [ "$STF_URL" == "" ]; then
    echo "Please specify stf url using ENV['STF_URL']"
    exit 1
fi

if [ "$STF_TOKEN" == "" ]; then
    echo "Please specify stf token using using ENV['STF_TOKEN']"
    exit 1
fi

function add_device
{
    response=$(curl -X POST -H "Content-Type: application/json" \
                 -H "Authorization: Bearer $STF_TOKEN" \
                 --data "{\"serial\": \"$DEVICE_SERIAL\"}" $STF_URL/api/v1/user/devices)

    success=$(echo "$response" | jq .success | tr -d '"')
    description=$(echo "$response" | jq .description | tr -d '"')

    if [ "$success" != "true" ]; then
        echo "Failed because $description"
        exit 1
    fi

    echo "Device $DEVICE_SERIAL added successfully"
}

function remote_connect
{
    response=$(curl -X POST \
                 -H "Authorization: Bearer $STF_TOKEN" \
                $STF_URL/api/v1/user/devices/$DEVICE_SERIAL/remoteConnect)

    success=$(echo "$response" | jq .success | tr -d '"')
    description=$(echo "$response" | jq .description | tr -d '"')

    if [ "$success" != "true" ]; then
        echo "Failed because $description"
        exit 1
    fi
    remote_connect_url=$(echo "$response" | jq .remoteConnectUrl | tr -d '"')

    adb connect $remote_connect_url

    echo "Device $DEVICE_SERIAL remote connected successfully"
}

function remove_device
{
    response=$(curl -X DELETE \
                 -H "Authorization: Bearer $STF_TOKEN" \
                $STF_URL/api/v1/user/devices/$DEVICE_SERIAL)

    success=$(echo "$response" | jq .success | tr -d '"')
    description=$(echo "$response" | jq .description | tr -d '"')

    if [ "$success" != "true" ]; then
        echo "Failed because $description"
        exit 1
    fi

    echo "Device $DEVICE_SERIAL removed successfully"
}
```

### Using NodeJs
#### Connect to a device and retrieve its remote debug URL

```js
// stf-connect.js

var Swagger = require('swagger-client');

var SWAGGER_URL = 'https://rehub.example.com/api/v1/swagger.json';
var AUTH_TOKEN  = 'xx-xxxx-xx';

// Using Promise
var client = new Swagger({
  url: SWAGGER_URL
, usePromise: true
, authorizations: {
    accessTokenAuth: new Swagger.ApiKeyAuthorization('Authorization', 'Bearer ' + AUTH_TOKEN, 'header')
  }
})

var serial = process.argv.slice(2)[0]

client.then(function(api) {
  return api.devices.getDeviceBySerial({
    serial: serial
  , fields: 'serial,present,ready,using,owner'
  }).then(function(res) {
      // check if device can be added or not
      var device = res.obj.device
      if (!device.present || !device.ready || device.using || device.owner) {
        console.log('Device is not available')
        return
      }

      // add device to user
      return api.user.addUserDevice({
        device: {
          serial: device.serial
        , timeout: 900000
        }
      }).then(function(res) {
        if (!res.obj.success) {
          console.log('Could not add device')
          return
        }

        // get remote connect url
        return api.user.remoteConnectUserDeviceBySerial({
          serial: device.serial
        }).then(function(res) {
          console.log(res.obj.remoteConnectUrl)
        })
      })
  })
})
```

```bash
node stf-connect.js xxxx
# $PROVIDR_IP:16829
```

#### Disconnect a device once you no longer need it

```js
var Swagger = require('swagger-client');

var SWAGGER_URL = 'https://rehub.example.com/api/v1/swagger.json';
var AUTH_TOKEN  = 'xx-xxxx-xx';

var client = new Swagger({
  url: SWAGGER_URL
, usePromise: true
, authorizations: {
    accessTokenAuth: new Swagger.ApiKeyAuthorization('Authorization', 'Bearer ' + AUTH_TOKEN, 'header')
  }
})

var serial = process.argv.slice(2)[0]

client.then(function(api) {
  return api.user.getUserDevices({
    serial: serial
  , fields: 'serial,present,ready,using,owner'
  }).then(function(res) {
      // check if user has that device or not
      var devices = res.obj.devices
      var hasDevice = false

      devices.forEach(function(device) {
        if(device.serial === serial) {
          hasDevice = true;
        }
      })

      if (!hasDevice) {
        console.log('You do not own that device')
        return
      }

      return api.user.deleteUserDeviceBySerial({
        serial: serial
      }).then(function(res) {
        if (!res.obj.success) {
          console.log('Could not disconnect')
          return
        }
        console.log('Device disconnected successfully!')
      })
  })
})
```

```bash
node stf-disconnect.js xxxx
# Device disconnected successfully!
```

## Endpoint index

Every endpoint of the spec, by tag. This list is taken from `lib/units/api/swagger/api_v1.yaml`;
the request and response fields are in the spec itself.

### Your account (`user`)

| Method | Path | What it does |
|---|---|---|
| GET | `/user` | User Profile |
| GET | `/user/devices` | User Devices |
| POST | `/user/devices` | Add a device to a user |
| GET | `/user/devices/{serial}` | User Device |
| POST | `/user/devices/{serial}` | Places a device under user control |
| DELETE | `/user/devices/{serial}` | Delete User Device |
| POST | `/user/devices/{serial}/remoteConnect` | Remote Connect |
| DELETE | `/user/devices/{serial}/remoteConnect` | Remote Disconnect |
| GET | `/user/fullAccessTokens` | Gets your access tokens |
| GET | `/user/accessTokens` | Access Tokens |
| POST | `/user/accessTokens` | Create an access token |
| DELETE | `/user/accessTokens` | Removes your access tokens |
| POST | `/user/accessTokens/byTitle` | Obtains an access token by its title from an authorized user |
| GET | `/user/accessTokens/{id}` | Gets an access token |
| DELETE | `/user/accessTokens/{id}` | Removes an access token |
| POST | `/user/adbPublicKeys` | Adb public keys |
| DELETE | `/user/adbPublicKeys` | Remove adb public key |
| GET | `/devices/{serial}/size` | Gets the size of a device |
| GET | `/devices/{serial}/owner` | Gets the group owner of a device |
| GET | `/devices/{serial}/type` | Gets the type of a device |

### Devices

| Method | Path | What it does |
|---|---|---|
| GET | `/devices/{serial}/diagnostics` | Provider diagnostics and recovery history of a device (administrators only) |
| POST | `/devices/{serial}/reconnect` | Asks the provider to reconnect a device (administrators only) |
| GET | `/silent-devices/{provider}/{serial}` | Describe a live silent device without acquiring it |
| GET | `/devices` | Device List |
| GET | `/devices/adbRange` | AdbRange |
| GET | `/devices/{serial}` | Device Information |
| POST | `/devices/{serial}/recording` | Starts recording the screen |
| DELETE | `/devices/{serial}/recording` | Stops recording and returns the video |
| GET | `/devices/{serial}/watch` | Gets a token for watching a device under automation |
| GET | `/devices/{serial}/bookings` | Gets the bookings to which the device belongs |
| GET | `/devices/fake` | Device List |

### Autotests

| Method | Path | What it does |
|---|---|---|
| GET | `/autotests` | Get devices for autotests run |
| DELETE | `/autotests` | delete autotests run data |
| GET | `/autotests/queue` | Runs waiting for devices |
| GET | `/autotests/{id}/addDevices/` | Add devices for autotests group |
| POST | `/autotests/install/{serial}` | install apk on device by serial |
| POST | `/autotests/useDevice` | Use device and remote controll it in one method |

### Groups

| Method | Path | What it does |
|---|---|---|
| GET | `/groups` | Gets groups |
| POST | `/groups` | Creates a group |
| DELETE | `/groups` | Removes groups |
| GET | `/groups/{id}` | Gets a group |
| PUT | `/groups/{id}` | Updates a group |
| DELETE | `/groups/{id}` | Removes a group |
| GET | `/groups/{id}/devices` | Gets the devices of a group |
| PUT | `/groups/{id}/devices` | Adds devices into a transient group |
| DELETE | `/groups/{id}/devices` | Removes devices from a transient group |
| GET | `/groups/{id}/devices/{serial}` | Gets a device of a group |
| PUT | `/groups/{id}/devices/{serial}` | Adds a device into a transient group |
| DELETE | `/groups/{id}/devices/{serial}` | Removes a device from a transient group |
| GET | `/groups/{id}/users` | Gets the users of a group |
| PUT | `/groups/{id}/users` | Adds users into a group |
| DELETE | `/groups/{id}/users` | Removes users from a group |
| GET | `/groups/{id}/users/{email}` | Gets a user of a group |
| PUT | `/groups/{id}/users/{email}` | Adds a user into a group |
| DELETE | `/groups/{id}/users/{email}` | Removes a user from a group |
| PUT | `/groups/{id}/moderators/{email}` | Adds a user as a moderator to a group |
| DELETE | `/groups/{id}/moderators/{email}` | Removes a user as a moderator from a group |

### Teams

| Method | Path | What it does |
|---|---|---|
| GET | `/groups/{id}/teams` | Get group teams |
| GET | `/user/{email}/teams` | Get user teams |
| GET | `/teams` | Get all teams |
| POST | `/team` | Create team |
| GET | `/team/{id}` | Get team info by id |
| POST | `/team/{id}` | Update team with users or groups |
| DELETE | `/team/{id}` | Remove users or groups from team |
| DELETE | `/team/{id}/user/{email}` | remove user from team |
| DELETE | `/team/{id}/group/{group}` | remove group from team |
| DELETE | `/team/{id}/delete` | Delete team by id |

### Users

| Method | Path | What it does |
|---|---|---|
| GET | `/users` | Gets users |
| GET | `/users/alertMessage` | Gets the users alert message |
| GET | `/users/{email}` | Gets a user |

### Statistics

| Method | Path | What it does |
|---|---|---|
| POST | `/stats` | Write action to stats |
| GET | `/stats/usage` | Device usage over a period |

### Administrators only (`admin`)

| Method | Path | What it does |
|---|---|---|
| DELETE | `/users` | Removes users |
| PUT | `/users/alertMessage` | Updates the users alert message |
| PUT | `/users/groupsQuotas` | Updates the default groups quotas of users |
| POST | `/users/grantAdmin/{email}` | Gets users |
| DELETE | `/users/revokeAdmin/{email}` | Gets users |
| POST | `/users/{email}` | Creates a user |
| DELETE | `/users/{email}` | Removes a user |
| POST | `/users/service/{email}` | Creates a serviceUser |
| PUT | `/users/{email}/groupsQuotas` | Updates the groups quotas of a user |
| GET | `/users/{email}/devices` | Gets the devices controlled by a user |
| GET | `/users/{email}/devices/{serial}` | Gets a device controlled by a user |
| POST | `/users/{email}/devices/{serial}` | Places a device under user control |
| DELETE | `/users/{email}/devices/{serial}` | Remove a device from the user control |
| POST | `/users/{email}/devices/{serial}/remoteConnect` | Allows to remotely connect to a device controlled by a user |
| DELETE | `/users/{email}/devices/{serial}/remoteConnect` | Forbids to remotely connect to a device controlled by a user |
| GET | `/users/{email}/accessTokens` | Gets the access tokens of a user |
| POST | `/users/{email}/accessTokens` | Create an access token for a user |
| DELETE | `/users/{email}/accessTokens` | Remove the access tokens of a user |
| GET | `/users/{email}/accessTokens/{id}` | Gets an access token of a user |
| DELETE | `/users/{email}/accessTokens/{id}` | Removes an access token of a user |
| DELETE | `/devices` | Removes devices |
| PUT | `/devices/{serial}` | Adds device information |
| DELETE | `/devices/{serial}` | Removes a device |
| PUT | `/devices/{serial}/updateStorageInfo` | update device storage info |
| POST | `/devices/{serial}/use` | Use device by specified user. |
| PUT | `/devices/groups/{id}` | Adds devices into an origin group |
| DELETE | `/devices/groups/{id}` | Removes devices from an origin group |
| PUT | `/devices/{serial}/adbPort` | Renews adb port for device |
| PUT | `/devices/{serial}/quarantine` | Puts a device in quarantine |
| DELETE | `/devices/{serial}/quarantine` | Takes a device out of quarantine |
| GET | `/devices/{serial}/groups` | Gets the groups to which the device belongs |
| PUT | `/devices/{serial}/groups/{id}` | Adds a device into an origin group |
| DELETE | `/devices/{serial}/groups/{id}` | Removes a device from an origin group |
| GET | `/metrics` | Gets Prometheus metrics |
| GET | `/audit` | Audit log |
