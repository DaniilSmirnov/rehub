# rehub units

rehub is a set of independent processes (units). Each one is a subcommand of `stf`; all their
flags are in [units.md](../units.md). How they connect over the message bus is in
[units.md](units.md), and the whole system is drawn in [units-scheme.md](units-scheme.md).

* [api](#api)
* [app](#app)
* [appium-hub](#appium-hub)
* [auth](#auth)
* [device](#device)
* [ios-device, ios-provider](#ios-device-ios-provider)
* [tizen-device, vnc-device, fake-device](#tizen-device-vnc-device-fake-device)
* [poorxy](#poorxy)
* [processor](#processor)
* [provider](#provider)
* [proxy](#proxy)
* [storage](#storage)
* [websocket](#websocket)
* [scheme](#scheme)

## api
The **api** unit is the REST API (`/api/v1`) of rehub. It is built around an OpenAPI
specification (`lib/units/api/swagger/api_v1.yaml`) that defines every endpoint; the full
reference is [API.md](API.md).

The API is organized into several resource categories:
- User operations: profile, access tokens (with scopes), device booking
- Device operations: listing with filters, taking and releasing, remote debug, autotests
- Group and team operations: booking and partitioning
- Admin operations: users, devices, quarantine, statistics, audit log

Group, user and device-group writes run in MongoDB transactions. The broadcasts they cause
(GroupChange, DeviceChange, UserChange, ...) and the Ungroup of a device whose user lost access
are queued in the `outbox` collection in the same transaction; one api replica at a time (the
holder of the `outbox-relay` lease) sends them in order. The schedule of groups (activation,
end of a window, end of a booking) lives in the `groupTasks` collection: every api replica runs
due tasks, each one once. This replaced the groups-engine unit.

## app
The **app** unit serves the React UI (`ui/`) and its static assets, and redirects users who are
not signed in to the auth unit.

## appium-hub
The **appium-hub** unit is a WebDriver endpoint for Appium tests. A test asks for a device by
capabilities; the hub takes a matching device through the API, connects it over ADB and runs
the session on an Appium server. Ending the session releases the device. See
[APPIUM_HUB.md](APPIUM_HUB.md).

## auth
rehub supports several login methods:
- LDAP: enterprise directory
- Mock: any name and e-mail, for testing
- SAML 2.0: single sign-on
- OAuth 2.0: third-party providers
- OpenID Connect

`stf auth` serves several of them at once from one unit; `auth-ldap`, `auth-mock`,
`auth-oauth2`, `auth-openid` and `auth-saml2` still run a single method each. The auth unit
issues the JWT that the UI then uses for API requests and the WebSocket connection. See
[Auth.md](Auth.md).

## device
The **device** unit is the worker of one Android device. The provider forks one per device. It:
- streams the screen (minicap JPEG, or scrcpy H.264 with `--need-scrcpy`) and the device audio
- handles input (touches, keys, text, clipboard), shell, file explorer, app install and logs
- applies the environment emulation (time zone, theme, location, per-app language), Wi-Fi and
  Bluetooth toggles, screenshots and screen recording
- cleans the device up after a session (see [DEVICE_CLEANUP.md](DEVICE_CLEANUP.md))
- reports the battery and health that the processor uses for quarantine

## ios-device, ios-provider
**ios-provider** finds iPhones and iPads and forks an **ios-device** worker for each. The worker
drives the device through WebDriverAgent, on macOS with Xcode or on Linux with go-ios
(`--ios-backend go-ios`). See [ios-device.md](ios-docs/ios-device.md) and
[ios-linux.md](ios-docs/ios-linux.md).

## tizen-device, vnc-device, fake-device
- **tizen-device** connects a Samsung Tizen device over SDB.
- **vnc-device** connects any VNC/RFB server as a device (see [VNC_DEVICE.ru.md](VNC_DEVICE.ru.md)).
- **fake-device** answers device commands without hardware; it is for test stacks only.

A provider started with `--enable-api` spawns VNC and Tizen workers itself on request
(see [PROVIDER_API.md](PROVIDER_API.md)).

## poorxy
The **poorxy** unit is a small HTTP reverse proxy in front of the other HTTP units (app, auth,
api, websocket, storage). `stf local` uses it; Docker Compose and Kubernetes put nginx or an
ingress there instead.

## processor
The **processor** sits between the app side and the device side. It connects to the proxy with a
DEALER and binds the ROUTER that providers and device workers connect to, routes messages
between the two sides and writes device state to MongoDB. It also tracks device heartbeats
(presence; this used to be the reaper unit) and puts devices with an overheated, flat or failing
battery into quarantine (see [DEVICE_HEALTH.md](DEVICE_HEALTH.md)). It sends the notifications
to Slack, Telegram and webhooks (see [NOTIFICATIONS.md](NOTIFICATIONS.md)).

With `--auto-restore-owner` (`DH_PROCESSOR_AUTO_RESTORE_OWNER=true`, off by default) a device that disappears while
someone is using it, for example to reboot, is kept for that user for two minutes. When its worker reports ready
again, the processor joins it back to the same user with the same lease timeout, as long as the user is still a
member of the device's group and nobody took the device in the meantime. While it is held the API reports the device
as `claimed: true` and refuses to hand it to anyone else; the held-for user is never exposed. Set the flag the same
way on every processor.

## provider
The **provider** tracks the Android devices on its ADB server and forks a [device](#device)
worker for each one.

When a new device is detected, the provider:
1. Filters out unwanted devices (like remote devices if not allowed)
2. Introduces the device to the processor
3. Forks a device worker, with ports from its `--min-port`..`--max-port` pool

If a worker crashes or exits, the provider restarts it. The provider can also run a pool of
Android emulators and reset each one after use ([EMULATORS.md](EMULATORS.md)), and with
`--enable-api` it serves an HTTP API to connect devices on demand
([PROVIDER_API.md](PROVIDER_API.md)).

`rehub-agent`, written in Go, can replace `stf provider`: one process per provider instead of a
Node process per device. See [go-agent.md](go-agent.md).

## proxy
The **proxy** binds the single ROUTER that the app side (api, websocket) and the processors
connect to. It reads only the routing frames and never decodes the message body.

## storage
The **storage** units keep files: uploaded APKs, screenshots, recordings.

- `storage-temp`: files in a local folder (`--save-dir`); it also turns uploaded `.aab` bundles into APKs with bundletool
- `storage-s3`: files in Amazon S3 or a compatible store
- `storage-plugin-apk`: reads the manifest of an uploaded APK
- `storage-plugin-image`: resizes and converts images

## websocket
The **websocket** unit is the Socket.IO bridge between the UI and the message bus: almost every
action on a device (input, shell, install, files, booking) goes through it. Screen video and
audio go straight from the device worker to the browser over their own WebSocket.

## scheme
```mermaid
flowchart TB
    client([Browser])
    physDev([Device])
    adb[ADB server]
    mn[(MongoDB)]
    fs[(Files / S3)]

    poorxy[poorxy / nginx]
    app[app]
    auth[auth]
    api[api]
    ws[websocket]
    storage[[storage]]
    proxy{{proxy}}
    proc[processor]
    prov[provider]
    dev[device worker]

    client -->|HTTP| poorxy
    poorxy --> app
    poorxy --> auth
    poorxy --> api
    poorxy --> storage
    client <-->|Socket.IO| ws
    client <-->|screen / audio WebSocket| dev

    api <--> proxy
    ws <--> proxy
    proc <--> proxy
    prov <--> proc
    dev <--> proc

    api <--> mn
    ws --> mn
    auth --> mn
    proc --> mn
    dev --> mn
    storage --> fs
    ws -->|HTTP| storage

    physDev --> adb --> prov
    adb <--> dev
    auth -->|JWT| client
```
