# Welcome to rehub!
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./doc/rehub-logo-dark.svg">
  <img src="./doc/rehub-logo.svg" width="300" alt="reHub">
</picture>

## About Project

rehub is a fork of [VK DeviceHub](https://github.com/VKCOM/devicehub), which itself is a fork of the DeviceFarmer/stf project developed by members of VK Company.

rehub is maintained by Daniil, one of the original authors of DeviceHub.

If you have ideas, suggestions, or would like to participate in development, we welcome you to join our development chat ([link](https://vk.me/join/QCCJfaPu544UDzXgQrXe1jNVMyVEdh9bFZg=)).

You can watch a presentation about the original project at the Heisenbug 2024 conference by following this link:
[Presentation at Heisenbug 2024 conference](https://heisenbug.ru/talks/cee3ec59796e43f6a3d4ae508db157d3/?referer=/schedule/days/)
<img src="https://raw.githubusercontent.com/VKCOM/devicehub/refs/heads/master/doc/showcase.png" alt="VK Devicehub">

## How to run
Run `docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env up` and a local production-like installation of DeviceHub will be launched on your computer. The nginx proxy listens on ports 80 and 443, so the UI is available at `https://localhost` (the certificate is self-signed). See [docker-compose-prod.yaml](./docker-compose-prod.yaml) for more information.
On macOS add the override file: `docker compose -f docker-compose-prod.yaml -f docker-compose-macos.yaml --env-file scripts/variables.env up`. Docker Desktop cannot pass USB devices into containers, so the provider uses the adb server on the host: start it with `adb start-server`.
Note: some features require direct access to the provider instance from the browser, so if you are running the provider on a different machine - make sure you pass accessible url to the --public-ip or configure location properly

If you also want to add an iOS device see [this document](doc/ios-docs/ios-device.md)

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

### Database
- **Using MongoDB**: Utilizes MongoDB instead of RethinkDB for enhanced performance and flexibility.

### Operating System Support
- **Android**:
  - Supports a wide range of versions from 2.3.3 (SDK level 10) to 14 (SDK level 34).
  - Compatibility with Wear 5.1 and Fire OS, CyanogenMod, and other Android-based distributions.
  - **No Root Required**: All functionalities work without the need for root access.
- **iOS**:
  - All devices that are supported by Appium's WebDriverAgent are available in the UI
  - Simple taps and gestures and button presses are supported
  - Ability to install apps on iOS devices
  - Ability to control device without XCTest by [ESP32](doc/ios-docs/esp32.md)
  - Extended remote debugging is planned

### Remote Control and Screen View
- **Remote Control**: Seamlessly control any device from your browser.
- **Real-time Screen View**: Achieve refresh speeds of 30-40 FPS, depending on device specifications and Android version.
- **Rotation Support**: Supports automatic and manual rotation adjustments for optimal viewing.
- **Keyboard Input**: Type text directly from your keyboard with support for meta keys.
- **Copy and Paste**: Includes support for copy and paste operations, though may require manual paste on older devices.
- **Multitouch Support**: Enables multitouch interactions on touch screens and gesture support on regular screens.
- **Drag & Drop Installation**: Easily install and launch `.apk` files with drag-and-drop functionality.
- **Reverse Port Forwarding**: Access your local server directly from the device, even across different networks.
- **Web Browsing**: Open websites in any browser with real-time detection of installed browsers.

### Device Management
- **Device Inventory Monitoring**: Keep track of connected devices, battery levels, and hardware specs.
- **Device Search**: Quickly find devices by various attributes using powerful search queries.
- **User Identification**: Identify users connected to devices and monitor device usage.
- **Device Location**: Display identifying information on screen for easy physical location.
- **Battery Tracking**: Monitor battery level and health for each device.

### Booking & Partitioning Systems
- **Partitioning System**: Allocate devices to different projects or organizations for an unlimited period.
- **Booking System**: Reserve devices for users during specified time periods.
- **Group Management**: Organize devices, users, and schedules into groups for efficient management.
- **Detailed Documentation**: Refer to detailed documentation for instructions on using the booking and partitioning features.

### Group Inventory Management
- **Group Status Monitoring**: Monitor the status of groups, including activity, readiness, and pending status.
- **Group Search**: Search and filter groups based on various attributes for easy management.
- **Group Communication**: Contact group owners via email directly from the interface.

### Device and User Management
- **Device Management**: Search for devices, remove devices based on filters, and manage device annotations and controls.
- **User Management**: Create, search, and remove users, manage user rights, and set group quotas.
- **User Communication**: Contact users via email and create service users via command line interface (CLI).

### REST API
- **Simple REST API**: Access the system's functionalities programmatically using a simple REST API. Refer to the API documentation for details.


## A Quick Note About Security

Originally, STF was an internal project without robust security measures and encryption.
However, we have addressed different issues and Common Vulnerabilities and Exposures (CVEs). Additionally, we have updated dependencies that had CVEs.

We welcome contributions to further enhance the security of the project.

### Internal message bus
Units talk to each other over ZeroMQ (the proxy ROUTER on 7110, the processor ROUTER on 7160). Set the same `ZMQ_SECRET` environment variable for every unit, including providers on other hosts, to enable CURVE: traffic is encrypted and only units that know the secret can connect. Without a secret, only loopback and local IPC/inproc endpoints are allowed. Network endpoints refuse to start. Set a random `ZMQ_SECRET` in [scripts/variables.env](scripts/variables.env) for Compose deployments; see [bus security and upgrade notes](doc/ZEROMQ_SECURITY.ru.md).


## Building

Once you have installed all the requirements, you can proceed to fetch the remaining dependencies.

Start by fetching all NPM and Bower modules:

```bash
npm install
```

Additionally, you may want to link the module so that you can access the `stf` command directly from the command line:

```bash
npm link
```

With these steps completed, you should have a functional installation ready for local development.


## Running

STF consists of several independent processes that typically need to be launched separately. In our setup, each of these processes is its own unit. Refer to [DEPLOYMENT.md](doc/deployment/DEPLOYMENT.md) and [Setup Examples](https://github.com/devicefarmer/setup-examples) for more details.

However, for development purposes, there's a handy command to quickly launch all the required processes along with a mock login implementation. Please note that you **must** have MongoDB running beforehand.

```bash
docker run --rm -d -p 27017:27017 -h 127.0.0.1 --name mongo mongo:6.0.10 --replSet=test && sleep 4 && docker exec mongo mongosh --eval "rs.initiate();"
```

This command will start MongoDB locally.

In addition to native user accounts, STF provides an administrator level with increased rights on certain features (e.g., booking & partitioning systems, management of users & devices, etc.). The built-in administrator user has the following default credentials:
- Name: `administrator`
- Email: `administrator@fakedomain.com`

Another built-in object is the root standard group to which users and devices belong the first time they register with the STF database. Its default name is `Common`.

These built-in objects are created in the STF database if they do not already exist.

You can override the default values of these built-in objects by setting the following environment variables before initializing the STF database through the `stf local` or `stf migrate` commands:
- Root standard group name: `STF_ROOT_GROUP_NAME`
- Administrator user name: `STF_ADMIN_NAME`
- Administrator user email: `STF_ADMIN_EMAIL`

Once configured, you're ready to start up STF itself:

```bash
stf local
```

After the [webpack](http://webpack.github.io/) build process has finished (which may take a moment), your private STF instance should be accessible at [http://localhost:7100](http://localhost:7100). If you had devices connected before running the command, those devices should now be available for use. Otherwise, check your console for any errors. You can plug in or unplug devices at any time.

If you need to access STF from other machines, you can use the `--public-ip` option for quick testing:

```bash
stf local --public-ip <your_internal_network_ip_here>
```


## Updating

To update your development version, simply pull the repository and run `npm install` again.

## FAQ

### I already use STF with RethinkDB. How can I migrate to MongoDB?

You need to set up MongoDB and then run:

```bash
stf migrate-to-mongo
```

### Can I deploy STF to actual servers?

Yes, please refer to [DEPLOYMENT.md](doc/deployment/DEPLOYMENT.md) and [Setup Examples](https://github.com/devicefarmer/setup-examples) for deployment instructions.

### Will I have to change battery packs all the time?

Battery packs in devices that are in constant use typically last from 4 to 8 months. After this period, they begin to swell.
Expanded batteries should be replaced as soon as possible. Note that this issue isn't specific to STF; it's a common occurrence over time.
If you have come up with an interesting solution for running devices without batteries, please [let us know](https://vk.me/join/QCCJfaPu544UDzXgQrXe1jNVMyVEdh9bFZg=).

Ensure that your devices are set up to allow the display to turn off entirely after a short timeout, around 30 seconds or so. STF will wake it up when necessary. Otherwise, you risk reducing the lifetime of your device.

Note that you may encounter a problem if your USB hubs cannot both provide enough power for charging and support a data connection at the same time (data connections require power too). This can cause a device to stop charging when being used, resulting in many charging cycles. If this happens, you will need to use a better USB hub.

### Once I have the system running, can I pretty much leave it as is, or is manual intervention required?

In our experience, the system runs smoothly most of the time, with occasional issues mostly related to USB connections. Typically, you'll need to intervene about once a week.

The most common issue is when a device loses all its active USB connections momentarily. While errors may appear in the logs, the worker process will usually recover or get respawned automatically, requiring no action from your side.

However, there are some common errors that do require manual intervention:

* **One device worker keeps getting respawned all the time**
  - Rebooting the device usually resolves this issue. If the device stays online long enough, you might be able to reboot it from the UI. Otherwise, SSH into the server and manually run `adb reboot`.
  - This could indicate USB problems, and the device may need to be relocated. Simplifying your setup can reduce such issues. Check the provider logs for the device's errors.
  - We're working on implementing periodic automatic restarts and better graceful recovery to mitigate this issue.

* **A whole group of devices keeps dying at once**
  - These devices are likely connected to the same USB hub, which could be faulty, or there may be compatibility issues. This often occurs with USB 3.0 hubs or USB extension cards. Avoid USB 3.0 hubs and USB extension cards where possible.

* **A device that should be online is not showing up in the list or is showing up as disconnected**
  - Check the provider logs for the device's errors.

### How do I uninstall STF from my device?

When you unplug your device, all STF utilities except STFService stop running automatically. There's no harm in force stopping or uninstalling it.

To uninstall the STFService, run the following command:

```bash
adb uninstall jp.co.cyberagent.stf
```

You may also want to remove our support binaries, although they won't run unless the device is connected to STF. You can do this as follows:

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

## Testing

Refer to [TESTING.md](doc/TESTING.md) for testing instructions.

## Contributing

To contribute, please read the guidelines outlined in [CONTRIBUTING.md](CONTRIBUTING.md).

## Other Docs

If you still have questions try to [![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/VKCOM/devicehub) or contact us in discussions

## License

For licensing information, please see [LICENSE](LICENSE).

Copyright © 2024 V Kontakte LLC. Licensed under the Apache License 2.0 (see the [LICENSE](LICENSE) file for the full list of copyright holders).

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
