# rehub units: how they connect

Every flag of every unit is in [units.md](../units.md) (generated from `stf <command> --help`).
What each unit does is in [units-describe.md](units-describe.md), and the whole system with
HTTP, the database and the devices is in [units-scheme.md](units-scheme.md).

## Message bus

The units talk over ZeroMQ with ROUTER/DEALER sockets and Protobuf envelopes (`lib/wire`).
There are two routers:

- **proxy** binds one ROUTER. It is the only entry point of the app side: `api`, `websocket`
  and every `processor` connect to it with a DEALER. It reads only the routing frames and
  never decodes the message body.
- **processor** binds a device-facing ROUTER. Providers and device workers (`provider`,
  `ios-provider`, `ios-device`, `tizen-device`, `vnc-device`, `fake-device`, the Go
  `rehub-agent`) connect to it. A device is addressed by `provider name + serial`, because
  serials are not unique across providers (emulators all start at `emulator-5554`).

```mermaid
flowchart LR
    subgraph app side
        api[api]
        ws[websocket]
    end
    proxy{{proxy ROUTER<br/>7110 in compose, 7150 in stf local}}
    subgraph processors
        proc1[processor A]
        proc2[processor B]
    end
    subgraph device side
        prov[provider / rehub-agent]
        worker[device workers]
        other[ios-device, tizen-device,<br/>vnc-device, fake-device]
    end

    api -- DEALER --> proxy
    ws -- DEALER --> proxy
    proc1 -- DEALER --> proxy
    proc2 -- DEALER --> proxy
    prov -- DEALER --> proc1
    worker -- DEALER --> proc1
    other -- DEALER --> proc2
```

`proc1` and `proc2` stand for any number of processors. Each one binds its own device ROUTER
(`--bind-router`, 7160 by default) and providers connect to one of them.

### Ports

| Endpoint | Bound by | Default |
| --- | --- | --- |
| Proxy ROUTER | `stf proxy --bind-router` | `tcp://*:7110` (`stf local` uses `tcp://127.0.0.1:7150`, so it does not clash with the websocket HTTP port) |
| Processor ROUTER | `stf processor --bind-router` | `tcp://*:7160` |

### Security

Set the same `ZMQ_SECRET` for every unit, providers on other hosts included, to turn on
CURVE: traffic is encrypted and only units that know the secret can connect. Without a
secret only loopback and IPC/inproc endpoints are allowed, and network endpoints refuse to
start. See [ZEROMQ_SECURITY.ru.md](ZEROMQ_SECURITY.ru.md).

### Presence

The processor tracks device heartbeats itself and marks a device absent when they stop
(this used to be a separate `reaper` unit). The old `triproxy`, `reaper`, `log-mongodb` and
`groups-engine` units no longer exist.
