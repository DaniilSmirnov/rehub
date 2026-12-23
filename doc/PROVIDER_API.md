# Provider API: connecting devices on demand

A provider started with `--enable-api` serves an HTTP API that connects
devices without restarting anything. Besides ADB devices (`adb connect
host:port`) it starts VNC and Tizen devices: the provider spawns their
`vnc-device` / `tizen-device` worker itself, with ports from its own
`--min-port`..`--max-port` pool, restarts it when it dies and stops it on
disconnect. No separate compose service per VNC or Tizen device is needed.

```sh
stf provider --name lab --enable-api --api-host 0.0.0.0 --api-token "$PROVIDER_API_TOKEN" ...
```

`--api-token` is required when the API listens outside loopback; send it as
`Authorization: Bearer <token>`. State lives in memory: after a provider
restart, connect the devices again.

## Connect

`POST /api/v1/remote-devices`, answered with `202 {provider, type, serial}`.

| Field | Types | Meaning |
|-------|-------|---------|
| `type` | | `adb` (default), `vnc` or `tizen` |
| `host`, `port` | all | ADB: `adb connect` target. VNC: the VNC server. Tizen: the TV's sdb endpoint |
| `idleTtl` | all | Seconds of inactivity before an owned device is released |
| `webhook` | all | URL notified of `device.connected`, `device.ready`, `device.connect_failed`, `device.disconnected` (ADB also `device.acquired`, `device.released`) |
| `serial` | vnc, tizen | Defaults to `<type>-<host>-<port>` |
| `name` | vnc, tizen | Shown as the device name |
| `password` | vnc | VNC password. Passed to the worker through its environment, never on its command line, and never shown by the API |
| `os`, `model` | vnc | Shown as the platform and the model |
| `silent`, `hideHeader`, `emails`, `groupId`, `connectUrl`, `connectCommand` | adb | ADB only (see `lib/units/provider/remote-devices/request.ts`); refused for VNC and Tizen |

```sh
curl -X POST http://provider:7130/api/v1/remote-devices \
  -H "Authorization: Bearer $PROVIDER_API_TOKEN" -H 'Content-Type: application/json' \
  -d '{"type": "vnc", "host": "192.168.1.50", "port": 5900, "password": "secret", "name": "Kiosk", "os": "Linux"}'
# {"provider":"lab","type":"vnc","serial":"vnc-192.168.1.50-5900"}
```

Errors: `400` for an invalid body or a type the provider was not started for,
`409` for a device already connected (by serial or by address), `503` when the
port pool is exhausted. A VNC device takes 2 ports, a Tizen device 4, an ADB
device 2.

## Inspect and disconnect

- `GET /api/v1/remote-devices`: every device connected through the API, each with its `type` and `state`
  (`connecting` until its worker is ready, `active`, `releasing`).
- `GET /api/v1/remote-devices/{serial}`
- `DELETE /api/v1/remote-devices/{host}/{port}`: stops the worker (VNC, Tizen) or drops the adb connection.

## Failures

A VNC or Tizen worker that dies is restarted. After 5 failures in a row
without becoming ready the device is dropped: `device.connect_failed` if it
never got ready, `device.disconnected` with reason `worker_failed` otherwise.
