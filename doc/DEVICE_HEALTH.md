# Device health and quarantine

A device in **quarantine** is not picked by automatic selection: `/api/v1/autotests` and booking
by amount (`POST /groups/{id}/devices` with `amount`). A person can still open it from the device
list, which shows a warning sign next to its status with the reason.

## Automatic quarantine

The processor checks every battery event of a device:

| Rule | Default | Back in the pool at |
|---|---|---|
| battery level below | 10% | 10 points above the limit (20%) |
| battery temperature above | 50°C | 5 degrees below the limit (45°C) |
| Android reports the battery as `dead`, `overheat`, `over_voltage` or `unspecified_failure` | always | once it reports something else and the other rules pass |

The gap between the limit and the return point keeps a device from going in and out on every reading.

Set the limits on the processor; 0 turns a rule off:

```bash
stf processor --quarantine-min-battery 15 --quarantine-max-temp 45 ...
# or
DH_QUARANTINE_MIN_BATTERY=15 DH_QUARANTINE_MAX_TEMP=45
```

## Quarantine by hand

Administrators can put a device in quarantine with a reason (a cracked screen, a flaky USB port) in
**Settings → Devices** or through the API. Such a quarantine is never lifted automatically.

```bash
curl -X PUT -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  --data '{"reason": "cracked screen"}' https://rehub.example.org/api/v1/devices/R58M123/quarantine
curl -X DELETE -H "Authorization: Bearer $TOKEN" https://rehub.example.org/api/v1/devices/R58M123/quarantine
```

The state is the `quarantine` field of the device: `{reason, since, manual, by}`, or `null`.
