# Deploying rehub

[Русская версия](DEPLOYMENT.ru.md)

This page helps you pick a way to run rehub and explains what runs where. The step-by-step
guides are:

- [Docker Compose](docker.md): one host, or one central host plus device hosts.
- [Kubernetes](kubernetes.md): a cluster, with the devices plugged into some of its nodes.
- [systemd units](systemd.md): the old way, kept for existing installations only
  ([moving from systemd to Compose](systemd-to-docker.md)).

## Which way to choose

| You have | Use | Containers | Entry point |
|---|---|---|---|
| One machine with a few devices, you want to try rehub or serve a small team | [All-in-one Compose](docker.md#all-in-one-installation) | 3, plus a one-off setup | `http://<host>:7100` |
| A server for the farm, HTTPS, real logins, maybe device hosts elsewhere | [Full Compose](docker.md#full-installation) | 14, plus 3 one-off setup steps | `https://<host>` |
| Device hosts in other rooms or offices, one central rehub | Full Compose or Kubernetes, plus [a provider host](docker.md#devices-on-other-hosts) per room | 2 per device host | |
| A Kubernetes cluster you already run | [Kubernetes](kubernetes.md) | the same units as pods | your Ingress |
| iPhones | Any of the above for the server part; the iOS provider runs on a Mac or on Linux with go-ios ([iOS](../ios-docs/ios-device.md), [iOS on Linux](../ios-docs/ios-linux.md)) | | |

All of them use the same MongoDB database layout, so you can start with all-in-one and move
to the full installation or to Kubernetes later: copy the database over
([backups](docker.md#backups-and-restore)) and the users, groups and devices stay.

## What runs where

rehub is a set of processes called *units*. They talk to each other over a
[ZeroMQ](https://zeromq.org/) bus and keep their state in MongoDB. Browsers reach them through
one HTTP entry point (nginx in Compose, the `rehub-gateway` in Kubernetes).

```mermaid
flowchart LR
    browser([Browser])
    subgraph central[Central part]
        nginx[nginx / gateway<br/>80, 443]
        app[app<br/>UI]
        auth[auth<br/>login]
        api[api<br/>REST]
        ws[websocket]
        storage[storage-temp<br/>+ apk / image plugins]
        proxy[proxy<br/>bus, app side :7110]
        processor[processor<br/>bus, device side :7160]
        groups[groups-engine]
        mongo[(MongoDB<br/>replica set)]
    end
    subgraph host[Device host]
        provider[provider]
        adb[ADB server]
        phones[[USB devices]]
    end
    browser --> nginx
    nginx --> app & auth & api & ws & storage
    nginx -- "screens: /d/provider/port/" --> provider
    api & ws & groups --> proxy
    processor --> proxy
    provider -- "ZeroMQ, CURVE" --> processor
    provider --> adb --> phones
    app & auth & api & ws & processor & groups --> mongo
```

| Unit | Command | What it does |
|---|---|---|
| app | `stf app` | Serves the web UI |
| auth | `stf auth-mock`, `stf auth --strategy ...` | Login pages; signs the login token ([login methods](../Auth.md)) |
| api | `stf api` | REST API under `/api/v1` |
| websocket | `stf websocket` | Live updates and device control for the UI |
| storage-temp | `stf storage-temp` | Keeps uploaded files (APKs, images) |
| storage-plugin-apk, storage-plugin-image | `stf storage-plugin-*` | Read APK manifests, resize images |
| proxy | `stf proxy` | Bus for the server units (port 7110) |
| processor | `stf processor` | Bus for the devices (port 7160); keeps device state in the database |
| groups-engine | `stf groups-engine` | Bookings and device groups on a schedule |
| migrate | `stf migrate` | Creates and updates the database; runs once at every start |
| provider | `stf provider` or `rehub-agent` | Finds the devices on its host and starts a worker for each |
| ADB server | `devicefarmer/adb` | Talks to the USB devices |

Each unit is described in more detail in [units-describe.md](../units-describe.md); every flag
of every unit is in [units.md](../../units.md).

## Ports

| Port | Who listens | Who must reach it |
|---|---|---|
| 443, 80 | nginx (full Compose) | users' browsers |
| 7100 | `rehub` container (all-in-one) | users' browsers |
| 12010-12100 | provider (full Compose, provider hosts, Kubernetes nodes with devices) | browsers for `adb connect` (remote debugging); nginx for screens |
| 7400-7499 | provider inside all-in-one | users' browsers (screens and `adb connect`) |
| 7160 | processor | providers, including those on other hosts |
| 7110 | proxy | server units only |
| 27017 | MongoDB | server units only |
| 5037 | ADB server | the provider on the same host only |

Each device takes **two** ports from the provider range: one for its screen and one for
`adb connect`. The range 12010-12100 serves 45 devices per provider host.

## Two secrets

Every installation needs two random values. Generate each once with `openssl rand -hex 32`,
keep them out of Git, and give the same values to every unit and every provider host:

- `STF_SECRET` signs the login tokens. Anyone who knows it can sign in as anyone.
- `ZMQ_SECRET` encrypts the bus (CURVE) and lets only your own units connect. Without it,
  network bus addresses refuse to start. Details: [ZEROMQ_SECURITY.ru.md](../ZEROMQ_SECURITY.ru.md).

## Images

Every push to `develop`, `master` and every `v*` tag publishes
`ghcr.io/daniilsmirnov/rehub:<tag>` (Linux amd64 only). Use a release tag such as `v1.6.0` for
a farm people depend on, and `develop` to try the newest changes. `sha-<commit>` tags pin an
exact build.

## Before you go live

- [ ] `STF_SECRET` and `ZMQ_SECRET` are random and the same on every host.
- [ ] Users sign in with LDAP, OAuth2, OpenID or SAML, not with the mock login
      ([how](docker.md#real-logins)).
- [ ] HTTPS with a certificate the browsers trust ([Compose](docker.md#your-own-certificate),
      [Kubernetes](kubernetes.md#6-open-it-to-users)).
- [ ] Image pinned to a release tag.
- [ ] MongoDB backed up on a schedule ([how](docker.md#backups-and-restore)).
- [ ] Bus port 7160 is reachable only from your provider hosts.
- [ ] On personal phones, provider cleanup is off; on farm phones, consider turning it on
      ([device cleanup](../DEVICE_CLEANUP.md)).
