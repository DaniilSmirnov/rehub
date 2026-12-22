# Audit log and usage statistics

Both are for administrators: **Settings → Activity** in the UI, or the REST API.

## Audit log

Every entry says who did what, to which device or entity, and when. Entries are stored in the
`audit` MongoDB collection and removed after 365 days (TTL index on `timestamp`).

What is logged:

| Source | Actions |
|---|---|
| processor | `device.take` (with `usage`: use, automation, ...), `device.release` (with `reason`) |
| websocket | `shell.command` (with the command), `device.install*`, `device.uninstall*`, `device.reboot*`, `connect.start*`/`connect.stop` (remote ADB), `fs.retrieve*`, `browser.clear`, `airplane.set`, `wifi.set`, `bluetooth.set`, `bluetooth.cleanBonds`, access token and ADB key changes, `shell.settings.execute` (shell on all devices) |
| api | every authenticated call that is not GET/HEAD/OPTIONS, as `api.<operationId>`, with the HTTP status |

Websocket commands are logged when they arrive, so an entry means the command was requested; a
command refused because the user does not own the device is still listed. REST entries carry
`success` from the response status.

Values whose key looks like a secret (`password`, `token`, `jwt`, `secret`, `cookie`,
`authorization`) are never stored; long strings are cut to 500 characters.

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://rehub.example.org/api/v1/audit?serial=R58M123&action=shell.&from=2026-12-01T00:00:00Z&limit=100"
```

Filters: `email`, `serial`, `action` (a prefix, e.g. `device.` or `api.`), `from`, `to`, `limit`
(up to 1000), `offset`. Newest first.

## Usage statistics

`GET /api/v1/stats/usage?from=...&to=...` (default: the last 30 days) pairs the take and release
events of each device into sessions and returns, per device, the number of sessions, the time in
use, utilization (share of the period) and the number of different users; and per user, sessions,
time in use and the number of devices. Devices nobody used in the period are listed with zero
sessions, which is the list to look at when deciding which devices the farm does not need.

The events come from the `statistics` collection that the processor already wrote before this
feature, so the report covers past periods too.

`POST /api/v1/stats` (custom events from clients) now stores them as `custom` events, apart from the
device events the report is built from.
