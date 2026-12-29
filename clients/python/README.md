# rehub-client (Python)

Python client for the [rehub](https://github.com/DaniilSmirnov/rehub) REST API (`/api/v1`),
generated with [openapi-python-client](https://github.com/openapi-generators/openapi-python-client)
from `lib/units/api/swagger/api_v1.yaml`. There is one module per operation, grouped by tag
(`rehub_client.api.devices`, `.autotests`, `.groups`, ...), with sync and async functions.

```bash
pip install rehub-client
```

```python
from rehub_client import AuthenticatedClient
from rehub_client.api.autotests import capture_devices, free_devices

client = AuthenticatedClient(base_url="https://rehub.example.com/api/v1", token="YOUR-TOKEN")

with client:
    run = capture_devices.sync(client=client, amount=2, timeout=600, run="nightly-123", need_amount=True)
    try:
        for device in run.group.devices:
            print(device.serial, device.remote_connect_url)
    finally:
        free_devices.sync(client=client, group=run.group.id)
```

Each operation module has `sync`, `sync_detailed` (with status code and headers), `asyncio` and
`asyncio_detailed`. Create the access token in the UI under **Settings → Keys**.

The package version follows the rehub release it was generated from. To build it from a checkout:

```bash
pip install -r clients/python/requirements-build.txt
clients/python/generate.sh
python -m build clients/python
```
