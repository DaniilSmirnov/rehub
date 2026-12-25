# Device agents in Go

Status: all phases are in `develop` (PR #91). Tried on a real Android phone on 2026-12-25 (see
[Checked](#checked)); not yet run in production. How to start it: [Running](#running).
Decision 2026-12-25: the device agents are rewritten whole in Go, not one module at a time inside
the Node workers.

## Goal

Today a provider forks one Node process per device (`lib/cli/provider/index.ts`, `fork(cli, …)`),
each with the whole dependency tree loaded. The Go agent replaces the provider and every device
worker it starts with **one process per provider**: each device is a set of goroutines, not a
process.

What it buys:

- memory: one runtime per provider instead of one per device;
- the screen, remote ADB and every other per-device stream run without sharing an event loop with
  the rest of the device;
- a single static-ish binary for providers, including the macOS iOS provider.

## What does not change

The agent speaks the same protocol as the Node workers, so a farm can run Node and Go providers
side by side and switch one provider at a time:

- ZeroMQ DEALER per device with routing id `providerName\0serial`, CURVE keys derived from
  `ZMQ_SECRET` exactly as `lib/util/zmqcurve.ts` does (HMAC label `devicehub-zmq-curve-`);
- frames of `lib/wire/frame.ts` (`D`, `E`, `R` kinds, reply paths, `txn_` correlation ids);
- messages of `lib/wire/wire.proto` (Go code generated from the same file);
- the screen WebSocket protocol the UI uses (`access_token.<jwt>` subprotocol, `on`/`off`/`size`,
  `start <banner>`, binary frames, `auth_success`/`auth_error`, close 1008/1011/1013);
- device-side binaries: STFService, minitouch, minicap, minirev, scrcpy-server, WebDriverAgent;
- CLI flags of `stf provider` and `stf ios-provider` (the Go binary takes the same names with one
  dash); VNC devices come through the provider API, as with `stf provider --enable-api`.

Units that are not device agents stay in Node: app, api, auth-*, websocket, processor, proxy,
groups-engine, storage-*, migrate. Tizen devices stay in Node.

## Layout

```
go/
  cmd/rehub-agent/      the provider: Android (default), `rehub-agent ios`
  cmd/rehub-screen/     screen streams alone, for testing against a device
  internal/auth         screen tokens (jwtutil)
  internal/screen       leases, roles, WebSocket clients
  internal/adb          adb server client: host services, shell, sync, track-devices
  internal/adbbridge    ADB transport server for `adb connect`, minirev reverse tunnels
  internal/android      scrcpy/minicap stream, H.264 relay, audio
  internal/ios          WDA MJPEG stream
  internal/ios/wda      WebDriverAgent client (gestures, keys, rotation, battery, display)
  internal/ios/usbmux   usbmuxd client and port forwarding
  internal/ios/goios    go-ios commands, syslog parsing
  internal/vnc          RFB client, framebuffer, JPEG stream
  internal/control      stdio link (rehub-screen only)
  internal/wire         generated protobuf, frames, DeviceWire, replies
  internal/zmq          DEALER/ROUTER over libzmq, CURVE
  internal/device       transport, group, heartbeat, registration, presence, silent devices
  internal/stfservice   STFService agent and service protocol
  internal/provider     Android and iOS providers, health, diagnostics, emulators, HTTP API
  internal/srv          srv+ endpoints
  internal/agent        one device: Android, iOS and VNC agents and their plugins
```

ZeroMQ goes through libzmq with cgo (`github.com/pebbe/zmq4`): pure Go implementations have no
CURVE. The image installs `libzmq5`; the Dockerfile builds the binary in a `go-builder` stage and
puts it at `/usr/local/bin/rehub-agent`.

## Phases

All phases are done on `di/go-agent-full`.

| Phase | Content | Node code it replaces |
|---|---|---|
| 0 | Screen streams (Android scrcpy/minicap/audio, iOS MJPEG, VNC), JWT, leases | `*/plugins/screen/stream.ts`, `screen/util/*`, `resources/scrcpy.ts`, `vnc-device/support/*` |
| 1 | Core: protobuf, frames, DeviceWire, ZMQ + CURVE, router, group, heartbeat, solo, registration, absent on exit | `base-device/**`, `lib/wire/{frame,device-transport,router,util}.ts`, `lib/util/{zmqsocket,zmqcurve}.ts` |
| 2 | Android provider: track-devices, health check every 30 s (3 failures make a device stuck), recovery (TCP reconnect, USB `usb:` restart, backoff 30 s → 5 min), idle reconnect, adb autostart, `srv+` endpoints, diagnostics and manual recovery, emulator pool | `provider/{index,ADBObserver,control,diagnostics,emulator-pool}.ts`, `lib/util/ProcessManager.ts` |
| 3 | Android device: identity, STFService, minitouch, screen, shell, logcat, install, reboot, clipboard, browser, ringer, wifi, bluetooth, airplane, mute, filesystem, cleanup, emulator reset, boot wait | `device/plugins/**`, `device/resources/**`, `device/support/**` |
| 4 | Remote ADB: ADB transport server with RSA AUTH against the owner's keys, minirev reverse tunnels (`adb reverse`), remote debug URL | `device/plugins/connect.ts`, `device/plugins/adb-reverse/*` |
| 5 | iOS with the go-ios backend: discovery (`ios list`), WDA (`ios runwda`) with usbmuxd forwarding, WDA client, screen, remote WDA behind the owner's token, syslog, install, reboot, diagnostics | `ios-provider/**`, `ios-device/**` (go-ios backend) |
| 6 | VNC devices and the provider API (remote adb and VNC devices on demand, overrides, recovery window, webhooks, bearer token) | `vnc-device/**`, `provider/remote-devices/**` |
| 7 | Silent devices (acquire/release/describe, snapshots, leases) | `base-device/support/silent-*` |
| 8 | Docker image with the agent, `docker-compose-go-agent.yaml`, e2e against `stf local` | — |

The Node device units stay in the repository: removing them is a separate decision once the Go
provider has run in production.

## Running

`rehub-agent` replaces `stf provider` (Android) and `stf ios-provider --ios-backend go-ios`
(iPhones). Everything else (processor, triproxy, websocket, app, api, auth, storage, MongoDB) is
the same Node stack as before, so start that first and point the agent at the processor.

### Requirements

- **libzmq** at run time: `libzmq5` on Debian/Ubuntu, `zeromq` from Homebrew on macOS. The agent
  is built with cgo (`github.com/pebbe/zmq4`) because pure Go ZeroMQ has no CURVE, so it is not a
  fully static binary and does not start without the library.
- To build it: Go 1.26 and the libzmq headers (`apt install libzmq3-dev` or `brew install zeromq`).
- The device-side resources (STFService, minicap, minitouch, scrcpy-server) come from the
  repository: `-resources-root` must point at a checkout with `vendor/` and `node_modules/`
  installed (`npm ci`). The Docker image has them at `/app`.
- The same `ZMQ_SECRET` as the rest of the deployment (see
  [ZEROMQ_SECURITY.ru.md](ZEROMQ_SECURITY.ru.md)); on loopback endpoints it may be empty.
- The same JWT secret as the auth unit: `-secret`, or `SECRET` in the environment.

### Building

```sh
cd go
CGO_ENABLED=1 go build -o ../.build/bin/rehub-agent ./cmd/rehub-agent
```

### Android

With the flags of `stf provider` (single dash, same names; `rehub-agent -h` lists them):

```
rehub-agent -name provider1 -connect-processor tcp://processor:7160 -adb-host adbd \
    -public-ip devices.example.com -min-port 7400 -max-port 7700 -secret $SECRET \
    -storage-url http://storage:3000/ -resources-root /app [-enable-api -api-token …]
```

`-connect-processor` is required and may be repeated. `-adb-host` takes a host only (the port is
`-adb-port`, 5037 by default). Add `-need-scrcpy` for H.264 screens, as with the Node provider.

### iPhones

`rehub-agent ios`, with the flags of `stf ios-provider --ios-backend go-ios`; it needs
[go-ios](https://github.com/danielpaulus/go-ios) on the `PATH` (or `-go-ios-path`) and a running
usbmuxd. It works on Linux and macOS:

```
rehub-agent ios -name mac1 -connect-processor tcp://processor:7160 -go-ios-path ios \
    -wda-bundle-id com.dhub.WebDriverAgentRunner -min-port 8100 -max-port 8499 -secret $SECRET
```

Each iPhone takes four ports (screen, remote WDA, WDA, MJPEG). URL patterns accept both
`${publicPort}` and `<%= publicPort %>`, as the Node units do (compose files need the second form).

### Docker

The image builds the agent in a `go-builder` stage, installs `libzmq5` and puts the binary at
`/usr/local/bin/rehub-agent`. [docker-compose-go-agent.yaml](../docker-compose-go-agent.yaml)
swaps the command of `devicehub-provider` for `rehub-agent`, with the same devices and ports:

```sh
docker compose -f docker-compose-prod.yaml -f docker-compose-go-agent.yaml \
    --env-file scripts/variables.env up -d
```

The override talks to the `adbd` container, so it is for Linux hosts with USB. With Docker
Desktop on macOS run the agent on the host instead (below), or pass
`-adb-host host.docker.internal` in your own override.

### Locally, next to `stf local`

Start the Node stack without its provider and run the agent against the adb server on the host:

```sh
stf local --without-provider --auth-type mock
./.build/bin/rehub-agent -connect-processor tcp://127.0.0.1:7160 \
    -storage-url http://localhost:7100/ -secret "kute kittykat" -resources-root . -cleanup=false
```

The defaults (`-adb-host 127.0.0.1`, ports 7400–7700, `-public-ip localhost`) match `stf local`;
`-secret` must equal its `--auth-secret` (`kute kittykat` unless `SECRET` is set).

Tips from running it on real phones:

- Use **`-cleanup=false` on personal phones**. Cleanup is on by default and, when a device is
  released, uninstalls every app a user installed during the session and cleans the folders of
  `-cleanup-folder`. On a farm that is what you want; on your own phone it removes your apps.
- Tizen devices stay on Node: keep `stf tizen-device` (or the Node provider) running for them,
  the Go agent does not serve them. The same goes for iPhones on the xcode backend and simulators,
  see below.
- A device whose firmware only installs whitelisted packages (some payment terminals refuse
  STFService with `INSTALL_FAILED_INVALID_APK … WhiteList-package`) cannot be served by either
  provider; the agent keeps retrying and logs an error every attempt.

## What the Go provider does not do

- Tizen devices: `stf tizen-device` stays in Node; the API refuses the `tizen` type.
- iOS with the xcode backend (Appium's WebDriverAgent build with xcodebuild) and iOS simulators:
  they stay in `stf ios-provider`. The go-ios backend works on Linux and macOS.
- ESP32 touch for iPhones: the Node provider never hands a board out either.
- File access on iPhones: no go-ios equivalent of `idb file` (the Node go-ios backend refuses it
  too).
- WDA health: the Go agent gives up after 4 failed checks in a row, where the Node worker stopped
  on the first.

## Checked

- `go test -race ./...` in CI (`go_checks.yaml`), with fakes for adb, STFService, RFB, WDA and
  usbmuxd, and fixtures produced by the Node code for the protocol.
- Against `stf local` (Node processor, MongoDB, UI):
  - Android device from a fake adb server: registration, identity, heartbeats, absent, screen
    stream to the owner's token, recovery of an API device whose agent fails;
  - a real `adb` 34 client through the remote ADB bridge: connect, shell, push/pull, `reverse`;
  - VNC through the provider API: the VNC browser e2e suite (`playwright.vnc.config.ts`) passes 5/5;
  - iPhone from fake go-ios and usbmuxd: identity, battery, display, MJPEG screen in the UI, taps
    reaching WDA, remote WDA URL.
- On a real Android 15 phone (2026-12-25, `stf local --without-provider` on macOS):
  registration, booking and release, screen in the UI, minitouch input, Home key, screenshot,
  health checks every 30 s without failures.
- Not yet run in production, nor on a real iPhone.

## Open questions

1. Tizen: port it too, or keep `stf tizen-device` in Node (the current state)?
2. Mixed farms: is running a Node provider and a Go provider against one processor in production
   wanted during the switch, or is it a staging-only step?
3. iOS on macOS: build the agent for darwin/arm64 in CI and ship it as a release asset?
