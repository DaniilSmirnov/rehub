# Using the rehub API to run automated tests

rehub has an API for automated tests: a test run captures devices, uses them and releases them
when it is done. For Appium tests there is also [the Appium hub](../APPIUM_HUB.md), which does
the capture and release for you.

## Authentication

Every call needs an access token. Create one in the UI under **Settings → Keys**. The
**Devices only** scope is enough for test runs; **Read only** cannot capture devices. Pass the
token in the `Authorization` header:

```bash
curl -H "Authorization: Bearer $REHUB_TOKEN" "https://rehub.example.com/api/v1/user"
```

## 1. Capture devices

`GET /api/v1/autotests` creates a group for the run and puts free devices into it.

**Parameters:**
- `amount`: how many devices to capture (required)
- `timeout`: how long the group lives, in seconds (required, at most 3 hours)
- `run`: name of the test run (required); it shows up in the UI and the audit log
- `need_amount`: `true` to fail unless exactly `amount` devices are free
- `runUrl`: link to the CI job, shown next to the run
- `wait`: if there are not enough free devices, wait up to this many seconds (at most 3600)
  instead of failing at once with `409`. Waiting runs are served in arrival order; a run whose
  filters match no free device does not hold up the ones behind it. `GET /api/v1/autotests/queue`
  shows who is waiting. The connection stays open while the run waits, so give the HTTP client a
  timeout longer than `wait`.

**Device filters:**
- `abi`: CPU architecture
- `model`: device model
- `type`: `android` or `ios`
- `sdk`: Android SDK level
- `version`: OS version

```bash
curl -H "Authorization: Bearer $REHUB_TOKEN" \
  "https://rehub.example.com/api/v1/autotests?amount=2&timeout=600&run=nightly-123&need_amount=true&type=android&wait=300"
```

The answer holds the group:

- `success`, `description`: result of the call
- `group.id`: the group of the run; you need it to release the devices
- `group.devices`: the captured devices

For Android, `remoteConnectUrl` of each device is the address for `adb connect`. For iOS it is
the WebDriverAgent URL for Appium.

## 2. Release devices

`DELETE /api/v1/autotests?group=<group id>` releases the devices when the run is over. If the
run crashes, the group still ends after `timeout`.

```bash
curl -X DELETE -H "Authorization: Bearer $REHUB_TOKEN" \
  "https://rehub.example.com/api/v1/autotests?group=$GROUP_ID"
```

## Python example

```python
import requests

BASE = "https://rehub.example.com/api/v1"
session = requests.Session()
session.headers["Authorization"] = f"Bearer {token}"

run = session.get(f"{BASE}/autotests", params={
    "amount": 2, "timeout": 600, "run": "nightly-123",
    "need_amount": "true", "abi": "arm64-v8a", "wait": 300,
}, timeout=330).json()
group_id = run["group"]["id"]
try:
    for device in run["group"]["devices"]:
        print(device["serial"], device["remoteConnectUrl"])
        # adb connect <remoteConnectUrl>, run the tests ...
finally:
    session.delete(f"{BASE}/autotests", params={"group": group_id})
```

## Ready-made clients

rehub publishes a Python and a TypeScript client generated from the spec with every release
([how to install them](../../clients/README.md)):

```python
from rehub_client import AuthenticatedClient
from rehub_client.api.autotests import capture_devices, free_devices

client = AuthenticatedClient(base_url="https://rehub.example.com/api/v1", token=token)
with client:
    run = capture_devices.sync(client=client, amount=2, timeout=600, run="nightly-123", wait=300)
    try:
        for device in run.group.devices:
            print(device.serial, device.remote_connect_url)
    finally:
        free_devices.sync(client=client, group=run.group.id)
```

```ts
import {createRehubClient} from '@daniilsmirnov/rehub-client'

const rehub = createRehubClient({url: 'https://rehub.example.com', token})
const {data: run} = await rehub.GET('/autotests', {params: {query: {amount: 2, timeout: 600, run: 'nightly-123'}}})
```

For another language, any OpenAPI generator makes a client from the spec, served at
`/api/v1/swagger.json` and kept in the repo at `lib/units/api/swagger/api_v1.yaml`:

```bash
npx @openapitools/openapi-generator-cli generate \
  -i https://rehub.example.com/api/v1/swagger.json -g java -o ./rehub-client
```

The full list of endpoints is in [API.md](../API.md).

## Limits

The autotest API sits on top of ordinary device groups. A regular user can capture at most 2
devices per run; administrators have no such limit.
