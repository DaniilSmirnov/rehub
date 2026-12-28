# Using rehub devices for Appium tests

> The simplest way is the [Appium hub](../APPIUM_HUB.md): point the Appium client at it and it
> takes, connects and releases devices by itself. This page describes doing the same by hand,
> for example with your own Appium Grid.

The [autotest API](HowToUseForAutotests.md) captures Android and iOS devices the same way. The
difference is in `remoteConnectUrl`: for Android it is an address for `adb connect`, for iOS it
is the WebDriverAgent URL.

```mermaid
sequenceDiagram
    participant CI as CI pipeline
    participant RH as rehub API
    participant AG as Appium / Grid
    participant D as Device

    CI->>RH: GET /api/v1/autotests
    RH-->>CI: group with remoteConnectUrl of each device
    alt Android
        CI->>AG: adb connect remoteConnectUrl, udid = remoteConnectUrl
    else iOS
        CI->>AG: webDriverAgentUrl = remoteConnectUrl
    end
    AG->>D: run the tests
    AG-->>CI: results
    CI->>RH: DELETE /api/v1/autotests?group=ID
```

## 1. Capture devices

```bash
# Android
curl -H "Authorization: Bearer $REHUB_TOKEN" \
  "https://rehub.example.com/api/v1/autotests?amount=2&timeout=600&run=android-run&need_amount=true&abi=arm64-v8a&type=android"

# iOS
curl -H "Authorization: Bearer $REHUB_TOKEN" \
  "https://rehub.example.com/api/v1/autotests?amount=1&timeout=600&run=ios-run&need_amount=true&type=ios"
```

The parameters (`amount`, `timeout`, `run`, `need_amount`, `wait` and the filters `abi`, `type`,
`model`, `sdk`, `version`) are described in [HowToUseForAutotests.md](HowToUseForAutotests.md).

## 2. Connect Appium

**Android.** Run `adb connect <remoteConnectUrl>` on the ADB server that Appium uses, then pass
the same address as `appium:udid`. A device accepts the connection only from the ADB keys of the
user who holds it: add the public key of that ADB server (`~/.android/adbkey.pub`) to the rehub
account of the token under **Settings → Keys → ADB Keys**.

**iOS.** Pass `remoteConnectUrl` as `appium:webDriverAgentUrl` (XCUITest driver). The WDA proxy
of rehub answers only requests that carry `Authorization: Bearer <JWT>` of the user who holds
the device, so put a gateway in front of Appium that adds the header, or use the Appium hub,
which does it for you.

## 3. Release devices

```bash
curl -X DELETE -H "Authorization: Bearer $REHUB_TOKEN" \
  "https://rehub.example.com/api/v1/autotests?group=$GROUP_ID"
```

If the run crashes, the group still ends after `timeout`.

## Python example (Android)

```python
import subprocess
import requests
from appium import webdriver
from appium.options.android import UiAutomator2Options

BASE = "https://rehub.example.com/api/v1"
api = requests.Session()
api.headers["Authorization"] = f"Bearer {token}"

run = api.get(f"{BASE}/autotests", params={
    "amount": 1, "timeout": 600, "run": "android-run", "type": "android", "wait": 300,
}, timeout=330).json()
group_id = run["group"]["id"]
try:
    address = run["group"]["devices"][0]["remoteConnectUrl"]
    subprocess.run(["adb", "connect", address], check=True)

    options = UiAutomator2Options()
    options.udid = address
    driver = webdriver.Remote("http://appium-grid:4444", options=options)
    try:
        driver.find_element("id", "com.example:id/login").click()
    finally:
        driver.quit()
finally:
    api.delete(f"{BASE}/autotests", params={"group": group_id})
```

## Notes

- A regular user can capture at most 2 devices per run.
- The token needs the **Devices only** or **Full access** scope.
