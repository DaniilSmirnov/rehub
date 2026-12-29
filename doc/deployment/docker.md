# Running rehub with Docker Compose

[Русская версия](docker.ru.md) · [Choosing a way to deploy](DEPLOYMENT.md) · [Kubernetes](kubernetes.md)

This guide takes you from an empty Linux server to a working farm. It covers two layouts:

- **[All-in-one](#all-in-one-installation)**: three containers on one host. Quick to start,
  plain HTTP, good for a trial or a small team.
- **[Full installation](#full-installation)**: every unit in its own container behind nginx with
  HTTPS. Use it for a farm people depend on, for real logins, and for device hosts elsewhere.

Commands below are run from the root of the repository unless said otherwise.

## Contents

- [Requirements](#requirements)
- [Getting the files](#getting-the-files)
- [All-in-one installation](#all-in-one-installation)
- [Full installation](#full-installation)
  - [1. Secrets](#1-secrets)
  - [2. Settings](#2-settings)
  - [3. Start](#3-start)
  - [4. Check that it works](#4-check-that-it-works)
  - [5. Connect devices](#5-connect-devices)
- [Real logins](#real-logins)
- [Your own certificate](#your-own-certificate)
- [macOS](#macos)
- [Go device agent](#go-device-agent)
- [Devices on other hosts](#devices-on-other-hosts)
- [Updating](#updating)
- [Backups and restore](#backups-and-restore)
- [Scaling](#scaling)
- [Stopping and removing](#stopping-and-removing)
- [Troubleshooting](#troubleshooting)
- [Files reference](#files-reference)

## Requirements

- A Linux x86-64 host. The image is built for `linux/amd64` only; on an ARM host it fails
  with `exec format error`.
- Docker Engine 24 or newer with the Compose plugin 2.24 or newer (`docker compose version`).
  The macOS override needs 2.24 for the `!override` tag.
- Memory for the server units (a few GB is a comfortable start) plus memory per device: the
  Node provider runs one process per connected device, the [Go agent](#go-device-agent) one
  process in all.
- 20 GB of disk for images, the database and uploaded files.
- USB access for the device host: the `adbd` container runs privileged and mounts
  `/dev/bus/usb`.
- `openssl` to generate the secrets.

Devices need USB debugging turned on (*Settings > Developer options > USB debugging*). Root is
not needed.

## Getting the files

The compose files use scripts and the nginx configuration from the repository, so clone it:

```bash
git clone https://github.com/DaniilSmirnov/rehub.git
cd rehub
git checkout v1.6.0   # or stay on develop for the newest changes
```

The image is pulled from `ghcr.io/daniilsmirnov/rehub`; nothing is built on your host unless you
ask for it with `docker compose build`.

## All-in-one installation

One `rehub` container runs every server unit (`stf local`) and a provider for the USB devices of
this host. Next to it run MongoDB and an ADB server.

1. Set a secret for login tokens in `scripts/variables.env`:

   ```bash
   sed -i "s/^STF_SECRET=.*/STF_SECRET=$(openssl rand -hex 32)/" scripts/variables.env
   ```

   If other people will open rehub from their computers, also set `STF_DOMAIN` to this host's
   name or IP as they will type it, for example `STF_DOMAIN=farm.example.com`.

2. Start it:

   ```bash
   docker compose -f docker-compose-allinone.yaml --env-file scripts/variables.env up -d
   ```

3. Open `http://<STF_DOMAIN>:7100/`. With the default mock login, type any name and e-mail.
   To get administrator rights, sign in as `administrator@fakedomain.com`.

4. Plug in a device and accept the *Allow USB debugging* prompt on its screen. It shows up in
   the device list within a few seconds.

### All-in-one settings

Put them in `scripts/variables.env`:

| Variable | Default | Meaning |
|---|---|---|
| `STF_SECRET` | (required) | Secret that signs the login tokens |
| `STF_DOMAIN` | `localhost` | Host name or IP the browsers use to reach this host |
| `REHUB_AUTH_TYPE` | `mock` | `mock`, `ldap`, `oauth2`, `saml2` or `openid` |
| `REHUB_AUTH_OPTIONS` | `[]` | Options of that login method as a JSON array without spaces, for example `["--ldap-url","ldap://ldap.example.com"]` |
| `REHUB_MAX_PORT` | `7499` | Last device port: 2 ports per device, so 7400-7499 serves 50 devices |
| `REHUB_TAG` | `develop` | Image tag |

The `rehub` container publishes 7100 (UI, API, logins) and 7400-`REHUB_MAX_PORT` (device
screens and `adb connect`). Both must be open to the users' browsers. The bus stays inside the
container, so all-in-one needs no `ZMQ_SECRET`.

### Limits of all-in-one

- No HTTPS. Put your own TLS proxy in front, or use the full installation.
- One host: devices on other machines cannot join.
- Units cannot be scaled or restarted one by one.

To move to the full installation later, [back up](#backups-and-restore) the database, start the
full installation and restore the backup into it. The database layout is the same.

## Full installation

`docker-compose-prod.yaml` starts:

| Service | Role |
|---|---|
| `nginx` | HTTPS entry point on 443 (and 80), routes to the units below |
| `devicehub-ssl` | One-off: creates a self-signed certificate in the `certs` volume |
| `devicehub-mongo` | MongoDB 7 as a one-member replica set |
| `devicehub-mongosetup` | One-off: initialises the replica set |
| `devicehub-migrate` | One-off: creates and updates the database (`stf migrate`) |
| `devicehub-app`, `-auth`, `-api`, `-websocket` | The web units |
| `devicehub-storage-temp`, `-storage-plugin-apk`, `-storage-plugin-image` | Uploads |
| `devicehub-proxy`, `devicehub-processor` | The bus |
| `devicehub-provider`, `adbd` | The devices of this host |

The units start in order: MongoDB, then the replica set, then the migration, then everything
else. One-off services show `Exited (0)` when they are done; that is expected.

### 1. Secrets

Generate both secrets and write them into `scripts/variables.env`:

```bash
sed -i "s/^STF_SECRET=.*/STF_SECRET=$(openssl rand -hex 32)/" scripts/variables.env
echo "ZMQ_SECRET=$(openssl rand -hex 32)" >> scripts/variables.env
sed -i "s/^MOCK_LOGIN_USERNAME=.*/MOCK_LOGIN_USERNAME=rehub/" scripts/variables.env
sed -i "s/^MOCK_LOGIN_PASSWORD=.*/MOCK_LOGIN_PASSWORD=$(openssl rand -hex 16)/" scripts/variables.env
```

The mock login lets anyone sign in as any user, so in this installation it sits behind a basic
auth password (`MOCK_LOGIN_USERNAME`, `MOCK_LOGIN_PASSWORD`): the browser asks for it before the
login page. Give it only to the people who try rehub, and switch to a real login method for
everyone else.

Compose refuses to start without `STF_SECRET`, `ZMQ_SECRET` and the mock password. The units
also refuse a well-known or short `STF_SECRET` when `NODE_ENV=production`. Do not commit this file with real values: keep a
copy outside the repository, for example `/etc/rehub/variables.env`, and pass that path to
`--env-file`.

### 2. Settings

`scripts/variables.env` is read twice: Compose substitutes the values into the commands, and
every unit gets them as environment variables.

| Variable | Example | Meaning |
|---|---|---|
| `STF_SECRET` | 64 hex characters | Signs login tokens. Same value on every host |
| `ZMQ_SECRET` | 64 hex characters | Encrypts the bus. Same value on every host and provider |
| `MOCK_LOGIN_USERNAME`, `MOCK_LOGIN_PASSWORD` | `rehub`, 32 hex characters | Basic auth in front of the mock login |
| `STF_DOMAIN` | `farm.example.com` | What users type in the browser. Used in the login redirects and in the screen addresses, so `localhost` works only on this machine |
| `STF_PORT` | `443` | HTTPS port users reach. If you change it, change the `443:443` mapping of `nginx` too |
| `AUTH_URL` | `auth/mock/` | Login page the app sends users to: `auth/mock/`, `auth/ldap/`, `auth/oauth/`, `auth/openid/`, `auth/saml/`, or `auth/` with several methods |
| `MONGODB_PORT_27017_TCP` | `mongodb://devicehub-mongo:27017` | MongoDB address. Point it at your own MongoDB (a replica set) to use one |
| `MONGODB_DB_NAME` | `stf` (default) | Database name. Keep the default on existing installations |
| `REHUB_TAG` | `v1.6.0` | Image tag; `develop` when unset |

Administrator and root group names can be changed before the first start with
`STF_ADMIN_NAME`, `STF_ADMIN_EMAIL` and `STF_ROOT_GROUP_NAME`.

Any unit flag can also be given as an environment variable with the `DH_` prefix:
`--ldap-bind-credentials` is `DH_LDAP_BIND_CREDENTIALS`. Use this for passwords, so they do
not show in `docker ps`.

### 3. Start

```bash
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env pull
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env up -d
```

The first start takes a minute or two.

> Tip: to type less, save the two flags in the shell:
> `alias rc='docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env'`,
> then `rc ps`, `rc logs -f`, `rc up -d`.

### 4. Check that it works

```bash
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env ps -a
```

Every service should be `running`, except `devicehub-ssl`, `devicehub-mongosetup` and
`devicehub-migrate`, which should be `Exited (0)`. Then:

```bash
curl -k -o /dev/null -w '%{http_code}\n' https://localhost/          # 200: the UI
curl -k -o /dev/null -w '%{http_code}\n' https://localhost/auth/mock/ # 200: the login page
curl -k -o /dev/null -w '%{http_code}\n' https://localhost/api/v1/devices # 401: API is up, wants a login
```

Open `https://<STF_DOMAIN>/`. The certificate is self-signed, so the browser warns once: accept
it, or [install your own](#your-own-certificate). With the mock login, enter the basic
auth password from `scripts/variables.env`, then sign in as `administrator@fakedomain.com` for
administrator rights.

### 5. Connect devices

1. Plug the device into the host by USB and accept *Allow USB debugging* on its screen. Tick
   *Always allow from this computer*, so the prompt does not come back.
2. Check that ADB sees it:

   ```bash
   docker exec adbd adb devices
   ```

   `device` is good. `unauthorized` means the prompt on the phone was not accepted.
3. The device appears in the UI within seconds and becomes available after a short first
   preparation.

The `devicefarmer/adb` image carries a well-known ADB key, so devices accept it after a restart
without asking again. Anyone who has this key and physical access to a device can use it; if
that matters to you, give the container your own key (see the image's documentation).

By default the provider runs with `--no-cleanup`: apps installed during a session stay on the
device. For a shared farm, see [device cleanup](../DEVICE_CLEANUP.md).

## Real logins

The default login (`auth-mock`) lets anyone in by typing an e-mail. Replace it before giving the
address to other people. Create `docker-compose.override.yaml` next to the other files; for
LDAP:

```yaml
services:
    devicehub-auth:
        command: >-
            stf auth --strategy ldap --port 3000
            --app-url https://${STF_DOMAIN}:${STF_PORT}
            --secret=${STF_SECRET}
            --ldap-url ldaps://ldap.example.com
            --ldap-search-dn ou=people,dc=example,dc=com
            --ldap-search-field uid
            --ldap-username-field cn
        environment:
            DH_LDAP_BIND_DN: cn=rehub,ou=services,dc=example,dc=com
            DH_LDAP_BIND_CREDENTIALS: ${LDAP_PASSWORD}
```

For OAuth2 (Google, GitLab, Keycloak and others), the callback address is
`https://<STF_DOMAIN>/auth/oauth/callback`:

```yaml
services:
    devicehub-auth:
        command: >-
            stf auth --strategy oauth2 --port 3000
            --app-url https://${STF_DOMAIN}:${STF_PORT}
            --secret=${STF_SECRET}
            --oauth-authorization-url https://sso.example.com/oauth/authorize
            --oauth-token-url https://sso.example.com/oauth/token
            --oauth-userinfo-url https://sso.example.com/oauth/userinfo
            --oauth-client-id rehub
            --oauth-callback-url https://${STF_DOMAIN}:${STF_PORT}/auth/oauth/callback
            --oauth-scope "openid email"
        environment:
            DH_OAUTH_CLIENT_SECRET: ${OAUTH_CLIENT_SECRET}
```

Then set `AUTH_URL` in `scripts/variables.env` to the method's page (`auth/ldap/`,
`auth/oauth/`), or to `auth/` if you list several methods in `--strategy`. Add the referenced
passwords (`LDAP_PASSWORD`, `OAUTH_CLIENT_SECRET`) to the same file, and start with both files:

```bash
docker compose -f docker-compose-prod.yaml -f docker-compose.override.yaml \
    --env-file scripts/variables.env up -d
```

Every method and its options: [Auth.md](../Auth.md) and `stf auth-<method> --help`.

If you keep the mock login and set `NODE_ENV=production`, the auth unit refuses to start unless
the mock is protected with `--use-basic-auth --basic-auth-username ... --basic-auth-password ...`.

## Your own certificate

nginx reads `cert.pem` and `key.pem` from `/etc/nginx/ssl`. By default that is the `certs`
volume with a self-signed certificate. To use your own, put the full chain into `cert.pem` and
the key into `key.pem` in a folder on the host, and mount it in the override file:

```yaml
services:
    nginx:
        volumes:
            - /etc/rehub/tls:/etc/nginx/ssl:ro
```

Restart nginx after renewing the certificate:
`docker compose ... restart nginx`. With Let's Encrypt, point certbot's `--deploy-hook` at that
command.

## macOS

Docker Desktop cannot pass USB devices into containers, so on a Mac the provider uses the ADB
server of the Mac itself. Install the Android platform tools (`brew install android-platform-tools`),
then:

```bash
adb start-server
docker compose -f docker-compose-prod.yaml -f docker-compose-macos.yaml \
    --env-file scripts/variables.env up -d
```

The override turns the `adbd` container off and points the provider at
`host.docker.internal:5037`.

## Go device agent

`rehub-agent` is a Go provider that serves all devices from one process instead of one Node
process per device. It is already in the image. To use it instead of `stf provider`:

```bash
docker compose -f docker-compose-prod.yaml -f docker-compose-go-agent.yaml \
    --env-file scripts/variables.env up -d
```

Tizen devices and iPhones on the xcode backend stay on the Node provider. Details and every flag:
[go-agent.md](../go-agent.md).

## Devices on other hosts

One central installation can serve devices plugged into other machines. Each such *provider
host* runs only `adbd` and a provider, from `docker-compose-provider.yaml`.

```mermaid
flowchart LR
    browser([Browser]) -- HTTPS --> nginx
    subgraph central[Central host]
        nginx --> units[app, api, ...]
        processor[processor :7160]
    end
    subgraph lab2[Provider host lab-2]
        provider --> adbd --> phones[[USB devices]]
    end
    provider -- "ZeroMQ + CURVE, 7160" --> processor
    nginx -- "screens: /d/lab-2/port/" --> provider
    browser -- "adb connect lab-2:port" --> provider
```

**On the central host:**

1. Open the processor port to the provider hosts. In `docker-compose.override.yaml`:

   ```yaml
   services:
       devicehub-processor:
           ports: !override
               - "7160:7160"
   ```

   Then allow 7160 in the firewall only from the provider hosts. The bus is encrypted and only
   units with `ZMQ_SECRET` can connect, but there is no reason to expose it further.
   If you would rather not open a port, an SSH tunnel or a VPN works too.

2. Let nginx forward screens to the new host. In `scripts/nginx.conf`, add its name to the map:

   ```nginx
   map $stfprovider $allowed_screen_provider {
     default 0;
     devicehub-provider 1;
     lab-2.example.com 1;
   }
   ```

   The name must resolve from the nginx container (DNS or `extra_hosts`). Then
   `docker compose ... restart nginx`.

**On the provider host:**

1. Clone the repository (or copy `docker-compose-provider.yaml`) and create `provider.env`:

   ```env
   STF_SECRET=<the same as on the central host>
   ZMQ_SECRET=<the same as on the central host>
   STF_DOMAIN=farm.example.com
   STF_PORT=443
   REHUB_PROCESSOR=tcp://farm.example.com:7160
   PROVIDER_NAME=lab-2.example.com
   PROVIDER_PUBLIC_IP=lab-2.example.com
   ```

   `PROVIDER_NAME` is the name nginx uses to reach this host; `PROVIDER_PUBLIC_IP` is the
   address users' computers use for `adb connect` (by default the same).

2. Start it:

   ```bash
   docker compose -f docker-compose-provider.yaml --env-file provider.env up -d
   docker compose -f docker-compose-provider.yaml --env-file provider.env logs -f provider
   ```

   The log shows `devices will connect to processor "tcp://farm.example.com:7160"`.

3. Ports 12010-12100 of the provider host must be reachable from the central nginx (screens)
   and from the users' computers (`adb connect`).

Several provider hosts each need their own `PROVIDER_NAME`. A provider host can also join a
[Kubernetes installation](kubernetes.md#devices-outside-the-cluster).

## Updating

1. [Back up the database](#backups-and-restore).
2. Read the release notes for changes that need action.
3. Set the new tag and restart:

   ```bash
   sed -i 's/^#\? *REHUB_TAG=.*/REHUB_TAG=v1.7.0/' scripts/variables.env
   git fetch && git checkout v1.7.0     # compose files and scripts of the same version
   docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env pull
   docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env up -d
   ```

`devicehub-migrate` runs again and updates the database before the other units start. Update
provider hosts to the same version: the units and the providers must speak the same protocol.

## Backups and restore

All state is in MongoDB: users, groups, bookings, devices, tokens. Uploaded APKs live in
`storage-temp` under `/tmp` of its container and are lost when the container is recreated,
for example on an update; they are meant to be temporary.

Backup:

```bash
docker exec devicehub-mongo mongodump --archive --gzip --db stf > rehub-$(date +%F).gz
```

Restore (replaces the current data):

```bash
docker exec -i devicehub-mongo mongorestore --archive --gzip --drop < rehub-2026-12-26.gz
```

For all-in-one the MongoDB container has no fixed name: use
`docker compose -f docker-compose-allinone.yaml exec -T devicehub-mongo ...` instead of
`docker exec devicehub-mongo ...`.

## Scaling

One host handles a few dozen devices without changes. If a unit becomes the bottleneck:

- Can run several copies: `devicehub-api`, `devicehub-processor`, `devicehub-storage-plugin-apk`,
  `devicehub-storage-plugin-image`. The api replicas share the group schedule and relay change
  events one at a time (leases in MongoDB), so each booking transition happens once. Each service has a fixed `container_name`, which Compose
  does not allow with `--scale`: remove it in an override first, then
  `docker compose ... up -d --scale devicehub-processor=3`.
- Keep a single copy: `devicehub-proxy`, `devicehub-mongo`,
  `devicehub-storage-temp`, `nginx`.
- Providers do not scale on one host: each publishes the same port range. Add devices on more
  [provider hosts](#devices-on-other-hosts) instead.

## Stopping and removing

```bash
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env stop    # stop, keep everything
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env down    # remove containers, keep data
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env down -v # remove the data too
```

## Troubleshooting

Start with the logs of the unit involved:

```bash
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env logs --tail 100 devicehub-provider
```

| Symptom | Cause and fix |
|---|---|
| `Set ZMQ_SECRET in scripts/variables.env` | The bus secret is missing: see [Secrets](#1-secrets) |
| `adbd` is `unhealthy` or restarts | It cannot reach USB: check that `/dev/bus/usb` exists and Docker can run privileged containers. On Docker Desktop use the [macOS override](#macos). `could not install *smartsocket* listener: Address family not supported by protocol` in its log means the host has no IPv6, which this ADB build expects |
| Other services stay `Created` | They wait for a dependency: look at `docker compose ps -a` for the first one that failed, often `devicehub-migrate` or `adbd` |
| `devicehub-migrate` exits with an error | MongoDB is not ready or the replica set is not initialised: check `logs devicehub-mongosetup` |
| Device missing from the list | `docker exec adbd adb devices`: `unauthorized` means accept the prompt on the phone; nothing listed means a cable or USB permission problem |
| Device is listed but stays *Preparing* | Look at the provider log for that serial; see [device recovery](../operations/device-recovery.md) |
| Login page reloads, or you are sent to `localhost` | `STF_DOMAIN` (and `STF_PORT`) do not match the address in the browser |
| Screen stays black or shows *connecting* | The browser could not open `wss://<STF_DOMAIN>/d/<provider>/<port>/`: the address must match `STF_DOMAIN`, the certificate must be accepted, and the provider name must be in the nginx map |
| `adb connect` from your computer times out | Ports 12010-12100 of the provider host are closed in the firewall |
| `auth-mock ... NODE_ENV is production` | Use a [real login](#real-logins) or protect the mock with basic auth |
| `exec format error` | The host is not x86-64; the image is amd64 only |

Bus problems (timeouts between units, `Undeliverable to processor` that does not stop after a
minute) are covered in [ZEROMQ_SECURITY.ru.md](../ZEROMQ_SECURITY.ru.md). A few
`Undeliverable` warnings right after a start are normal: the units come up at different times.

## Files reference

| File | What it is |
|---|---|
| `docker-compose-allinone.yaml` | All-in-one installation |
| `docker-compose-prod.yaml` | Full installation |
| `docker-compose-macos.yaml` | Override: ADB of the Mac instead of the `adbd` container |
| `docker-compose-go-agent.yaml` | Override: Go provider instead of `stf provider` |
| `docker-compose-provider.yaml` | A provider host for devices on another machine |
| `docker-compose-dev.yaml` | MongoDB only, for development with `stf local` |
| `scripts/variables.env` | Settings for all of the above |
| `scripts/nginx.conf` | Routes of the full installation |
| `scripts/mongo_setup.sh` | Initialises the MongoDB replica set |
| `docker-compose-*-tests.yaml`, `docker-compose-vnc-e2e.yaml` | Test environments for CI |
