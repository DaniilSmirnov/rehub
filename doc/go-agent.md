# Device agents in Go

Status: in progress (branch `di/go-agent`). Decision 2026-12-25: the device agents are rewritten
whole in Go, not one module at a time inside the Node workers.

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
- CLI flags of `stf provider`, `stf ios-provider`, `stf vnc-device` (the Go binary takes the same
  names).

Units that are not device agents stay in Node: app, api, auth-*, websocket, processor, proxy,
groups-engine, storage-*, migrate. Tizen devices stay in Node until decided otherwise.

## Layout

```
go/
  cmd/rehub-agent/      provider entry point (android; ios, vnc later)    phase 2 started
  cmd/rehub-screen/     screen streams alone, for testing against a device  done
  internal/auth         screen tokens (jwtutil)                             done
  internal/screen       leases, roles, WebSocket clients                    done
  internal/adb          adb server host protocol client                     started
  internal/android      scrcpy/minicap stream, H.264 relay, audio           done
  internal/ios          WDA MJPEG stream                                    done
  internal/vnc          RFB client, framebuffer, JPEG stream                done
  internal/control      stdio link (rehub-screen only)                      done
  internal/wire         generated protobuf + frames + DeviceWire            phase 1
  internal/zmq          DEALER/ROUTER over libzmq, CURVE                    phase 1
  internal/device       group, heartbeat, solo, registration, presence      phase 1
  internal/provider     adb track-devices, device supervision, ports        phase 2 started
  internal/agent        one device: register, heartbeat, plugins, absent    phase 2 started
  ...                   one package per Node plugin family                  phase 3-7
```

ZeroMQ goes through libzmq with cgo (`github.com/pebbe/zmq4`): pure Go implementations have no
CURVE. The runtime image needs `libzmq5`.

## Phases

Each phase lands as its own pull request into `develop`, with Go tests that run in CI. Nothing in
production uses the Go agent until phase 8.

| Phase | Content | Node code it replaces |
|---|---|---|
| 0 | Plan, module, screen streams (Android scrcpy/minicap/audio, iOS MJPEG, VNC), JWT, leases | `*/plugins/screen/stream.ts`, `screen/util/*`, `resources/scrcpy.ts`, `vnc-device/support/*` |
| 1 | Core: protobuf, frames, DeviceWire, ZMQ + CURVE, router, group, heartbeat, solo, registration, absent on exit, logging | `base-device/**`, `lib/wire/{frame,device-transport,router,util}.ts`, `lib/util/{zmqsocket,zmqcurve,lifecycle,logger}.ts` |
| 2 | Android provider: adb observer (poll, health check, stuck, idle reconnect), supervision and restart of device agents, port pool, diagnostics, emulator pool | `provider/{index,ADBObserver,control,diagnostics,emulator-pool}.ts`, `lib/util/ProcessManager.ts` |
| 3 | Android device: identity, properties, abi/sdk, display, STFService agent, minitouch, screen capture and recording, shell, logcat, install, reboot, clipboard, browser, ringer, wifi, bluetooth, airplane, mute, sd, filesystem, cleanup, environment, emulator reset | `device/plugins/**`, `device/resources/**`, `device/support/**` |
| 4 | Remote ADB (`adb connect`): ADB transport server with AUTH, minirev reverse tunnels, payload up to 1 MB | `device/plugins/connect.ts`, `device/plugins/adb-reverse/*` |
| 5 | iOS: provider (usbmuxd / go-ios), device (WDA client, touch incl. ESP32, install, filesystem, device log, info, port redirects) | `ios-provider/**`, `ios-device/**` |
| 6 | VNC devices and remote devices (API, webhooks, workers) | `vnc-device/**`, `provider/remote-devices/**` |
| 7 | Silent devices (acquire/release/describe, snapshots), remote debug | `base-device/support/silent-*`, `*/plugins/remotedebug.ts` |
| 8 | Cutover: Docker image with the agent, compose files, e2e suites against the Go provider, then removal of the Node device units | `lib/cli/{provider,device,ios-provider,ios-device,vnc-device}` |

### Phase 2 so far

`rehub-agent` tracks the adb server (`host:track-devices`, no polling), gives each usable device two
ports from the pool, and runs an agent goroutine for it: it connects to the processor, registers,
answers group messages, sends heartbeats and `DeviceReadyMessage`, and reports the device absent
when it goes away or the provider stops. A failed agent starts again after 10 s while adb still
reports the device. Flags follow `stf provider`: `-name`, `-adb-host`, `-adb-port`,
`-connect-processor` (repeatable, `tcp://` only), `-serial`, `-allow-remote`, `-min-port`,
`-max-port`, `-heartbeat-interval`, `-group-timeout`; CURVE keys come from `ZMQ_SECRET`.

Checked against a real `stf local` (Node processor, MongoDB): the device appears with
`present: true, ready: true` under the Go provider's name, stays present on heartbeats, and turns
`present: false` when the agent stops.

Still to do in phase 2: health check and stuck-device detection, idle reconnect, `srv+` processor
endpoints, diagnostics, emulator pool, provider API.

### Phase 3 so far

The agent reads `getprop` (plus MAC address and RAM), the marketing name and the display
(`wm size`, `wm density`, `dumpsys display` with the same vendor rules as `devutil.getDisplayInfo`)
before it registers, and answers the processor's `ProbeMessage` with `DeviceIdentityMessage`.
Checked against `stf local`: model, manufacturer, market name, SDK, version, RAM and display land
in MongoDB. Phone info (IMEI and so on) needs the STFService agent and is still empty.

The screen stream runs inside the agent on the device's first port. Before registering, the agent
pushes minicap (from `node_modules/@devicefarmer/minicap-prebuilt`, `-resources-root`) and, with
`-need-scrcpy`, the scrcpy server (from `vendor/scrcpy`) over the adb sync protocol, and puts the
URL from `-screen-ws-url-pattern` in the display. Group joins, renewals and leaves feed the screen
leases, so tokens are checked against the current owner. Checked against `stf local`: a device
booked through the API streams minicap frames to the owner's token. Rotation changes need
STFService and are not followed yet.

## Testing

- Unit tests per package (`go test ./...`), with fakes for the adb server, RFB server and WDA.
- Protocol tests that decode frames produced by the Node code (fixtures checked into
  `go/testdata`), so both sides stay compatible.
- Phase 8: the existing API and e2e suites run against a provider started from the Go binary.

## Open questions

1. Tizen: port it too, or keep `stf tizen-device` in Node?
2. Mixed farms: is running a Node provider and a Go provider against one processor in production
   wanted during the switch, or is it a staging-only step?
3. iOS on macOS: build the agent for darwin/arm64 in CI and ship it as a release asset?
