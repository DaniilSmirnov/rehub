# Appium hub

`stf appium-hub` is a WebDriver endpoint for Appium tests. A test points its Appium client at
the hub and asks for a device by capabilities; the hub takes a matching device, connects it and
runs the session on an Appium server. Ending the session releases the device. There is no need
to take, connect and release devices around the tests yourself, as in
[the manual flow](howto/HowToUseDevicesForAppium.md).

```
test ──WebDriver──▶ appium-hub ──REST──▶ rehub API     (take / release the device)
                        │
                        ├──ADB──▶ ADB server ──▶ device (remote ADB connection)
                        └──WebDriver──▶ Appium ──▶ device
```

## Running it

The hub needs an Appium server with the drivers your tests use, and the ADB server that Appium
uses. The simplest is to run all three on one host or in one container:

```bash
appium driver install uiautomator2
appium --port 4724 &
stf appium-hub --api-url https://rehub.example.com/api/v1 --appium-url http://127.0.0.1:4724
```

| Option | Default | |
|---|---|---|
| `--port` | 4723 | The port tests connect to |
| `--api-url` | (required) | The rehub REST API |
| `--appium-url` | `http://127.0.0.1:4724` | The Appium server that runs the sessions |
| `--adb-host`, `--adb-port` | `127.0.0.1`, 5037 | The ADB server Appium uses; the hub connects devices to it |
| `--system-port-start`, `--system-port-count` | 8200, 100 | Ports handed out as `appium:systemPort`; the count is also the most sessions at once |
| `--create-timeout` | 600 | Seconds Appium may take to start a session |

Every option can also be set as `DH_<OPTION>`, e.g. `DH_API_URL`.

**ADB key.** An Android device accepts a remote ADB connection only from the keys of the user
who holds it. Add the public key of the hub's ADB server (`~/.android/adbkey.pub` of the user
that runs it) to the rehub account whose token the tests use: Settings → Keys → ADB Keys.

**iOS.** The hub points Appium at the WebDriverAgent that the iOS provider already runs
(`appium:webDriverAgentUrl`), so it needs an Appium with the XCUITest driver on macOS.

## Capabilities

The hub reads the usual Appium capabilities and a few of its own, and removes its own before it
passes the session on to Appium.

| Capability | |
|---|---|
| `platformName` | `Android` or `iOS` |
| `appium:platformVersion` | OS version of the device |
| `appium:udid` | A specific device by serial; without it the hub takes any matching free device |
| `rehub:token` | rehub access token; or send `Authorization: Bearer <token>` |
| `rehub:model`, `rehub:abi`, `rehub:sdk` | Further device filters |
| `rehub:timeout` | Seconds the device stays taken, default 3600, at most 10800 |
| `rehub:idleTimeout` | A session with no command for this many seconds is ended, default 300 |
| `rehub:wait` | Seconds to wait in the queue for a free device (needs the autotests queue) |

The hub sets `appium:udid`, `appium:remoteAdbHost`, `appium:adbPort` and `appium:systemPort`
(Android) or `appium:webDriverAgentUrl` (iOS) itself, and `appium:automationName` when the test
does not.

## Example

```python
from appium import webdriver
from appium.options.android import UiAutomator2Options

options = UiAutomator2Options()
options.set_capability('rehub:token', 'YOUR-TOKEN')
options.set_capability('rehub:model', 'Pixel 8')
options.app = 'https://example.com/app.apk'

driver = webdriver.Remote('http://appium-hub.example.com:4723', options=options)
try:
    driver.find_element('id', 'com.example:id/login').click()
finally:
    driver.quit()  # releases the device
```

Both `http://host:4723` and `http://host:4723/wd/hub` work.

## Errors

When no device can be taken, the new session fails with `session not created` and rehub's reason,
e.g. `No device: Not Found (no free devices)`. A request for an unknown session answers
`invalid session id`. When the hub stops, it ends its sessions and releases their devices.
