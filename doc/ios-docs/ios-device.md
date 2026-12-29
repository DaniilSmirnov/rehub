# Adding an iOS device to rehub

Use ios-provider unit to add a provider that will track and manage port forwarding to the device.

For an example of running a single iOS device worker by hand, see [lib/cli/ios-device/start-ios.sh](../../lib/cli/ios-device/start-ios.sh). It starts `stf ios-device` with the device serial, WebDriverAgent port and ZeroMQ endpoints.

## Requirements

-   Installed `git`
-   Installed `idb`
-   Installed `xcodebuild`
-   Installed the `stf` command from this repository (clone this repository and do `npm ci` followed by `npm link`)
-   Access to MongoDB which used by stf
    Note: You need to create your own provisioning profile in Xcode for the WebDriverAgent project. Run `npm run setup-wda` to open it from `node_modules/appium-webdriveragent`.

## Usage

Then run, with the rest of rehub already up (`stf local` or Docker Compose):

```bash
stf ios-provider \
    --provider localworker \
    --connect-processor tcp://127.0.0.1:7160 \
    --screen-ws-url-pattern 'ws://localhost:<%= publicPort %>' \
    --public-ip localhost \
    --storage-url http://localhost:7100/
```

Use the same `ZMQ_SECRET` as the rest of the installation. On Linux, or to drive iPhones without
Xcode, add `--ios-backend go-ios`: see [ios-linux.md](ios-linux.md). The Go `rehub-agent ios`
takes the same flags ([go-agent.md](../go-agent.md)).

Also you can use ESP32 Implementation described in [this document](esp32.md)

## Determine the device name:

The device name is determined using idb list-targets.

## Port forwarding:

A [fork](https://github.com/irdkwmnsb/node-usbmux) of node-usbmux is used to forward ports 9100 and 8100 from the device to the local machine.

## Simulator E2E tests (macOS)

Run `npm run test:e2e:ios` from the repository root to build rehub and test it
against a dedicated iOS Simulator. See [prerequisites, scenarios and configuration](../../test/e2e/ios/README.md).
