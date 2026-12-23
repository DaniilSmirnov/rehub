# All-in-one installation

For a small installation, one host with its USB devices, rehub can run as three containers
instead of seventeen: MongoDB, an ADB server, and one `rehub` container that runs every server
unit (`stf local`: app, auth, API, websocket, processor, proxy, groups engine, storage) plus a
provider for the devices on this host.

```bash
# Set STF_SECRET (and STF_DOMAIN if others connect from elsewhere) in scripts/variables.env first
docker compose -f docker-compose-allinone.yaml --env-file scripts/variables.env up -d
```

The UI is then at `http://<STF_DOMAIN>:7100/`. Each device's screen goes through its own port
from 7400 on, so these ports must be reachable from the browsers too.

## Settings

Put them in `scripts/variables.env` or the environment of `docker compose`:

| Variable | Default | |
|---|---|---|
| `STF_SECRET` | (required) | Secret that signs the login tokens |
| `STF_DOMAIN` | `localhost` | Host name or IP the browsers use to reach this host |
| `REHUB_AUTH_TYPE` | `mock` | `mock`, `ldap`, `oauth2`, `saml2` or `openid` |
| `REHUB_AUTH_OPTIONS` | `[]` | Options of that auth unit as a JSON array without spaces, e.g. `["--ldap-url","ldap://ldap.example.com"]` |
| `REHUB_MAX_PORT` | `7499` | Last device port: 2 ports per device, so 7400–7499 serves 50 devices |
| `REHUB_TAG` | `develop` | Image tag from `ghcr.io/daniilsmirnov/rehub` |

`mock` lets anyone in by name and e-mail: use it only to try rehub out.

## When to use the full installation

Use [docker-compose-prod.yaml](docker-compose.md) instead when you need HTTPS in front (its nginx
terminates TLS and routes the device screens under one port), providers on other hosts, scaling
units independently, or S3 storage. Moving later keeps the data: both use the same MongoDB
database.
