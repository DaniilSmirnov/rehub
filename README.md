# Welcome to rehub!
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./doc/rehub-logo-dark.svg">
  <img src="./doc/rehub-logo.svg" width="300" alt="reHub">
</picture>

[Русская версия](README.ru.md)

## About the project

rehub is a device farm: it lets a team use Android phones, iPhones, tablets, Tizen and VNC
devices from the browser and from automated tests. It is a fork of
[VK DeviceHub](https://github.com/VKCOM/devicehub), which itself is a fork of the
DeviceFarmer/stf project developed by members of VK Company.

rehub is maintained by Daniil, one of the original authors of DeviceHub.

A talk about the original project at Heisenbug 2024:
[Presentation at Heisenbug 2024 conference](https://heisenbug.ru/talks/cee3ec59796e43f6a3d4ae508db157d3/?referer=/schedule/days/)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./doc/screenshots/control-dark.webp">
  <img src="./doc/screenshots/control-light.webp" alt="rehub: controlling a device from the browser">
</picture>

## Screenshots

The pictures follow your GitHub theme (light or dark). The device screens are drawn by the
mock that took the pictures.

| | |
|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="./doc/screenshots/devices-dark.webp"><img src="./doc/screenshots/devices-light.webp" alt="Device list"></picture> **Device list.** Tiles filter the list, `/` jumps to the search. | <picture><source media="(prefers-color-scheme: dark)" srcset="./doc/screenshots/devices-cards-dark.webp"><img src="./doc/screenshots/devices-cards-light.webp" alt="Device cards"></picture> **Cards view** of the same list. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./doc/screenshots/control-advanced-dark.webp"><img src="./doc/screenshots/control-advanced-light.webp" alt="Advanced tab"></picture> **Environment emulation:** time zone, theme, location, app language. | <picture><source media="(prefers-color-scheme: dark)" srcset="./doc/screenshots/statistics-dark.webp"><img src="./doc/screenshots/statistics-light.webp" alt="Usage statistics"></picture> **Usage statistics:** time in use, sessions, peak hours, CSV export. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./doc/screenshots/activity-dark.webp"><img src="./doc/screenshots/activity-light.webp" alt="Audit log"></picture> **Audit log:** who took a device, ran a shell command or installed an app. | <picture><source media="(prefers-color-scheme: dark)" srcset="./doc/screenshots/devices-admin-quarantine-dark.webp"><img src="./doc/screenshots/devices-admin-quarantine-light.webp" alt="Device quarantine"></picture> **Quarantine** of devices with a hot, flat or failing battery. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./doc/screenshots/keys-token-scopes-dark.webp"><img src="./doc/screenshots/keys-token-scopes-light.webp" alt="Access token scopes"></picture> **Access tokens** with scopes: full, devices only, read only. | <picture><source media="(prefers-color-scheme: dark)" srcset="./doc/screenshots/sign-in-dark.webp"><img src="./doc/screenshots/sign-in-light.webp" alt="Sign-in page"></picture> **Sign-in** with mock, LDAP, OAuth 2.0, OpenID Connect or SAML. |

<p>
<picture><source media="(prefers-color-scheme: dark)" srcset="./doc/screenshots/devices-dark-phone.webp"><img src="./doc/screenshots/devices-light-phone.webp" width="260" alt="Device list on a phone"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="./doc/screenshots/control-dark-phone.webp"><img src="./doc/screenshots/control-light-phone.webp" width="260" alt="Device control on a phone"></picture>
</p>

The UI works on phones too, and is translated into 14 languages.

## How to run

The quickest way to try rehub, on a Linux host with the devices plugged in by USB:

```bash
git clone https://github.com/DaniilSmirnov/rehub.git && cd rehub
sed -i "s/^STF_SECRET=.*/STF_SECRET=$(openssl rand -hex 32)/" scripts/variables.env
docker compose -f docker-compose-allinone.yaml --env-file scripts/variables.env up -d
```

Then open `http://localhost:7100` and sign in with any name and e-mail.

For HTTPS, real logins, devices on several hosts or Kubernetes, start from
[doc/deployment/DEPLOYMENT.md](doc/deployment/DEPLOYMENT.md): it helps you choose, and links to the step-by-step
guides for [Docker Compose](doc/deployment/docker.md) and [Kubernetes](doc/deployment/kubernetes.md).

To add an iOS device see [ios-device.md](doc/ios-docs/ios-device.md), and for iPhones on a
Linux host [ios-linux.md](doc/ios-docs/ios-linux.md).

### Go device agent

`rehub-agent` is a Go replacement for `stf provider`: one process per provider instead of one Node process per device. It speaks the same protocol, so it can replace the Node provider one provider at a time.

- In Docker: `docker compose -f docker-compose-prod.yaml -f docker-compose-go-agent.yaml --env-file scripts/variables.env up -d` (Linux hosts with USB; the override uses the `adbd` container).
- Android: `rehub-agent -connect-processor tcp://<processor>:7160 …`, with the flags of `stf provider` (single dash).
- iPhones: `rehub-agent ios …`, with the flags of `stf ios-provider --ios-backend go-ios`.
- It needs libzmq at run time (`libzmq5`, or `brew install zeromq`): ZeroMQ goes through cgo, because pure Go ZeroMQ has no CURVE.
- Tizen devices and iPhones on the xcode backend (and simulators) stay on the Node units.
- On a personal phone pass `-cleanup=false`, otherwise releasing the device uninstalls the apps installed during the session.

Building, every flag, running next to `stf local` and what is not ported yet: [doc/go-agent.md](doc/go-agent.md).

## Features

### Devices and platforms
- **Android** from 2.3.3 (SDK 10) to 14 (SDK 34), Wear, Fire OS and other Android-based systems. **No root required.**
- **iOS**: every device that Appium's WebDriverAgent supports, on macOS with Xcode or on Linux with [go-ios](doc/ios-docs/ios-linux.md). Taps, gestures, hardware buttons and app installs; a real mouse cursor through an [ESP32 board](doc/ios-docs/esp32.md).
- **Tizen** over SDB, and **any VNC/RFB server** as a device ([VNC_DEVICE.ru.md](doc/VNC_DEVICE.ru.md)).
- **Emulator pool**: the provider runs Android emulators and resets each one to a clean state after use ([EMULATORS.md](doc/EMULATORS.md)).
- **Provider API** to connect ADB, VNC and Tizen devices on demand, without restarts ([PROVIDER_API.md](doc/PROVIDER_API.md)).

### Remote control
- Control any device from the browser, at 30-40 FPS depending on the device and the Android version.
- **scrcpy H.264 streaming** as an option to minicap JPEG frames ([see below](#scrcpy)), and **device audio** in the browser ([see below](#android-device-audio)).
- Rotation, keyboard input with meta keys, copy and paste, multitouch and gestures.
- **Screenshots and screen recording** from the device panel ([SCREEN_RECORDING.md](doc/SCREEN_RECORDING.md)).
- **Shell** with history, a working directory kept between commands, Ctrl+C and Ctrl+L.
- **Wi-Fi and Bluetooth switches** that show the real state, plus dark theme, font size, "Don't keep activities" and language switches.
- **Environment emulation** on Android: time zone, theme, location and per-app language ([DEVICE_ENVIRONMENT.md](doc/DEVICE_ENVIRONMENT.md)).
- Drag and drop `.apk` (or `.aab`) files to install them, file explorer, logs, open links and deeplinks in any installed browser.
- Remote ADB debugging and reverse port forwarding, even across networks.
- **Picture-in-picture** of the device screen ([device-picture-in-picture.md](doc/device-picture-in-picture.md)), and **view-only watching** of a device that runs autotests ([automation-viewer.md](doc/automation-viewer.md)).

### Device management
- Inventory with battery level, temperature and hardware specs, search by any attribute.
- **Quarantine**: a device with an overheated, flat or failing battery is taken out of use automatically, and an admin can quarantine one by hand ([DEVICE_HEALTH.md](doc/DEVICE_HEALTH.md)).
- **Cleanup after each session**: remove installed packages, reset settings, reboot on a schedule ([DEVICE_CLEANUP.md](doc/DEVICE_CLEANUP.md)), and recovery of stuck devices ([device-recovery.md](doc/operations/device-recovery.md)).
- Show identifying information on the screen to find a device on the shelf.

### Booking, groups and teams
- **Partitioning**: give devices to projects or teams for an unlimited period.
- **Booking**: reserve devices for users for set time windows, once or on a schedule.
- **Teams** of users that share groups. Group changes run in MongoDB transactions, so a crash cannot leave a group half-changed ([group-roles.md](doc/groups/group-roles.md)).

### Automation
- **Autotest API**: a CI run captures devices and releases them when it is done; with `wait` it queues for free devices instead of failing ([HowToUseForAutotests.md](doc/howto/HowToUseForAutotests.md)).
- **Appium hub**: a WebDriver endpoint that picks a device by capabilities and releases it when the session ends ([APPIUM_HUB.md](doc/APPIUM_HUB.md)).
- **REST API** with an OpenAPI spec ([API.md](doc/API.md)), access tokens with scopes, and ready-made [Python and TypeScript clients](clients/README.md).

### Administration
- **Audit log** of who did what: taking and releasing devices, shell, installs, files, network, admin actions ([AUDIT.md](doc/AUDIT.md)).
- **Usage statistics**: time in use, sessions, fleet utilization, by day and peak hours, per device, model and user, with CSV export.
- **Notifications** to Slack, Telegram and webhooks ([NOTIFICATIONS.md](doc/NOTIFICATIONS.md)).
- **Metrics** for Prometheus and optional OpenTelemetry traces ([METRICS.md](doc/METRICS.md)).
- Users, rights, group quotas and service users from the UI or the CLI.
- **Login** through LDAP, OAuth 2.0, OpenID Connect, SAML 2.0 or mock, several at once ([Auth.md](doc/Auth.md)).

### Database
- **MongoDB** in place of RethinkDB ([mongo.md](mongo.md)).

## A quick note about security

STF started as an internal project without strong security. rehub fixes many issues and CVEs
and keeps its dependencies updated; the last audit added scope checks, SSRF protection, a
Content Security Policy and hardened auth. Contributions that improve security further are
welcome.

### Internal message bus
Units talk to each other over ZeroMQ (the proxy ROUTER on 7110, the processor ROUTER on 7160). Set the same `ZMQ_SECRET` environment variable for every unit, including providers on other hosts, to enable CURVE: traffic is encrypted and only units that know the secret can connect. Without a secret, only loopback and local IPC/inproc endpoints are allowed. Network endpoints refuse to start. Set a random `ZMQ_SECRET` in [scripts/variables.env](scripts/variables.env) for Compose deployments; see [bus security and upgrade notes](doc/ZEROMQ_SECURITY.ru.md).

How the units connect is described in [doc/units.md](doc/units.md), what each one does in
[doc/units-describe.md](doc/units-describe.md), and every flag of every unit in [units.md](units.md).

## Development

You need Node.js 22.22.2 or newer (CI and the Dockerfile use Node.js 22) with npm 10, Python with
setuptools (for a native npm dependency) and, for the Go agent, Go.

```bash
npm ci        # also builds the backend into .build and the UI
npm link      # puts the `stf` command on your PATH
```

`stf local` needs MongoDB running as a replica set:

```bash
docker run --rm -d -p 27017:27017 -h 127.0.0.1 --name mongo mongo:7.0 --replSet=test && sleep 4 && docker exec mongo mongosh --eval "rs.initiate();"
```

Then start every unit with a mock login:

```bash
stf local
```

rehub is then at [http://localhost:7100](http://localhost:7100). Devices that were connected
before the start are available right away; you can plug in or unplug devices at any time. To
reach it from other machines, pass `--public-ip <your internal IP>`.

To run only a provider on your machine next to a full installation in Docker, with a working
adb connection to the device:

```bash
MONGODB_PORT_27017_TCP=mongodb://localhost:27017 stf provider --connect-processor "tcp://localhost:7160" --storage-url "http://localhost/"
```

Use the same `ZMQ_SECRET` as in `scripts/variables.env`. Some features need the browser to
reach the provider directly, so in larger setups pass a reachable address in `--public-ip`.

### Built-in objects

Besides user accounts, rehub has an administrator level with more rights (booking and
partitioning, users and devices). The built-in administrator is:
- Name: `administrator`
- Email: `administrator@fakedomain.com`

The root group that users and devices join when they first register is called `Common`.

These objects are created in the database when they do not exist yet. To change them, set these
variables before `stf local` or `stf migrate` creates the database:
- Root group name: `STF_ROOT_GROUP_NAME`
- Administrator name: `STF_ADMIN_NAME`
- Administrator email: `STF_ADMIN_EMAIL`

### Updating

Pull the repository and run `npm ci` again.

## FAQ

### I already use STF with RethinkDB. How can I migrate to MongoDB?

Set up MongoDB and run:

```bash
stf migrate-to-mongo
```

### Can I deploy rehub to actual servers?

Yes, see [DEPLOYMENT.md](doc/deployment/DEPLOYMENT.md).

### Will I have to change battery packs all the time?

Battery packs in devices that are in constant use typically last from 4 to 8 months. After this period, they begin to swell.
Expanded batteries should be replaced as soon as possible. This isn't specific to rehub; it happens to any battery over time.
rehub's quarantine takes a device with an overheated or failing battery out of use automatically.

Make sure your devices let the display turn off after a short timeout, around 30 seconds. rehub wakes it up when needed. Otherwise, you risk reducing the lifetime of your device.

You may run into trouble if your USB hubs cannot both provide enough power for charging and support a data connection at the same time (data connections need power too). A device can then stop charging while in use, resulting in many charging cycles. If this happens, you will need a better USB hub.

### Once I have the system running, can I pretty much leave it as is, or is manual intervention required?

In our experience, the system runs smoothly most of the time, with occasional issues mostly related to USB connections. Typically, you'll need to intervene about once a week.

The most common issue is when a device loses all its active USB connections for a moment. While errors may appear in the logs, the worker process will usually recover or get respawned automatically, requiring no action from your side.

However, some common errors do require manual intervention:

* **One device worker keeps getting respawned all the time**
  - Rebooting the device usually resolves this issue. If the device stays online long enough, you can reboot it from the UI. Otherwise, run `adb reboot` on the provider host.
  - This could indicate USB problems, and the device may need to be moved. Simplifying your setup can reduce such issues. Check the provider logs for the device's errors.
  - See [device-recovery.md](doc/operations/device-recovery.md) for the automatic recovery and the admin diagnostics.

* **A whole group of devices keeps dying at once**
  - These devices are likely connected to the same USB hub, which could be faulty, or there may be compatibility issues. This often occurs with USB 3.0 hubs or USB extension cards. Avoid USB 3.0 hubs and USB extension cards where possible.

* **A device that should be online is not showing up in the list or is showing up as disconnected**
  - Check the provider logs for the device's errors.

### How do I uninstall rehub from my device?

When you unplug your device, all rehub utilities except STFService stop running automatically. There's no harm in force stopping or uninstalling it.

To uninstall STFService, run:

```bash
adb uninstall jp.co.cyberagent.stf
```

You may also want to remove the support binaries, although they won't run unless the device is connected to rehub:

```bash
adb shell rm /data/local/tmp/minicap \
  /data/local/tmp/minicap.so \
  /data/local/tmp/minitouch \
  /data/local/tmp/minirev \
  '/data/local/tmp/devicehub-scrcpy-server-*.jar'
```

Your device is now clean.

### Scrcpy

With `--need-scrcpy` (on `stf provider`, `stf device` or `stf local`) Android screens are streamed as H.264 by [scrcpy](https://github.com/Genymobile/scrcpy) instead of JPEG frames by minicap: the same picture takes less bandwidth, and the device encodes it in hardware. Input still goes through minitouch and STFService.

```bash
stf local --need-scrcpy
```

- The browser decodes the stream with WebCodecs: a recent Chrome, Edge, Safari or Firefox, over HTTPS (or `localhost`).
- `--scrcpy-bit-rate` sets the video bit rate at quality 80, the top of the quality slider (default 4 Mbit/s); lower qualities scale it down, and changing the quality restarts the stream. `--screen-frame-rate` caps the frame rate.
- The Docker image ships the scrcpy server. Elsewhere, download it once with `node --import tsx scripts/fetch-scrcpy-server.mts`, which checks its SHA-256. Without it, or when scrcpy cannot start on a device, the device falls back to minicap.

### Android device audio

The Android device toolbar has a **Listen to device** button. It starts a separate,
shared audio-only scrcpy session on demand; enabling audio does not restart video
and also works when the screen uses minicap. Only the device session owner can
listen. Muting, leaving the page, hiding the browser tab, or ending/changing the
device lease stops playback and releases capture when the last listener leaves.

The provider must have the bundled scrcpy server available (see above). Android
11 or newer is required; unlock Android 11 before enabling audio. Device/app audio
capture restrictions still apply; call audio is not guaranteed. The `output` source
redirects captured playback away from the phone's speaker while capture is active.
iOS audio and forwarding microphone audio to the device are not implemented here.

Audio travels through an authenticated WebSocket at the display URL with
`audio=1`, using the same access-token subprotocol as video. After `auth_success`,
`audio_start` announces `pcm-s16le`, 48000 Hz, two interleaved channels. Each binary
message contains complete PCM frames. Web Audio plays it after the user's click;
no browser audio-codec extension is needed. PCM costs approximately 1.54 Mbit/s
per listener before transport overhead. Playback queues are bounded and slow
listeners are disconnected instead of accumulating delayed audio. Audio has its
own playback clock and is not precisely synchronized with screen video.

## Testing

See [TESTING.md](doc/TESTING.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Questions, ideas and bug reports go to
[GitHub issues](https://github.com/DaniilSmirnov/rehub/issues).

## License

For licensing information, please see [LICENSE](LICENSE).

Copyright © 2024 V Kontakte LLC. Licensed under the Apache License 2.0 (see the [LICENSE](LICENSE) file for the full list of copyright holders).
