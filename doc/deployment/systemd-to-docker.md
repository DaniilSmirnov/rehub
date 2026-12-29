# Moving from systemd units to Docker Compose

The old openSTF systemd deployment (RethinkDB, two triproxies, a reaper, `stf-*.service` units)
no longer works with rehub: several of those units are gone and the bus is different. Move to
[Docker Compose](docker.md) or [Kubernetes](kubernetes.md). This table shows where each old unit
went in `docker-compose-prod.yaml`.

| systemd unit | Compose service | What changed |
|---|---|---|
| `adbd.service` | `adbd` | Same role, no manual port binding |
| `rethinkdb.service`, `rethinkdb-proxy-28015.service` | `devicehub-mongo` | MongoDB in replica set mode. Move old data with `stf migrate-to-mongo` |
| `stf-migrate.service` | `devicehub-migrate` | Runs once before the other units |
| `stf-app@.service` | `devicehub-app` | Settings come from `scripts/variables.env` |
| `stf-auth@.service` | `devicehub-auth` | `stf auth` can serve several login methods at once ([Auth.md](../Auth.md)) |
| `stf-api@.service` | `devicehub-api` | One DEALER to the proxy; it also runs the group schedule that `groups-engine` used to |
| `stf-websocket@.service` | `devicehub-websocket` | One DEALER to the proxy |
| `stf-triproxy-app.service` | `devicehub-proxy` | `stf proxy`, a single ROUTER on 7110 |
| `stf-triproxy-dev.service` | `devicehub-processor` | The device side is now the processor's own ROUTER on 7160 |
| `stf-processor@.service` | `devicehub-processor` | Also tracks presence and quarantine |
| `stf-reaper.service` | (none) | The processor tracks heartbeats itself |
| `stf-provider@.service` | `devicehub-provider` | Connects to the processor with `--connect-processor`; [rehub-agent](../go-agent.md) can replace it |
| `stf-storage-temp@.service`, `stf-storage-s3@.service` | `devicehub-storage-temp` | Use `stf storage-s3` in its place for S3 |
| `stf-storage-plugin-apk@.service`, `stf-storage-plugin-image@.service` | `devicehub-storage-plugin-apk`, `devicehub-storage-plugin-image` | Same roles |
| `stf-log-rethinkdb.service` | (none) | No equivalent; collect container logs your usual way |
| `stf-notify-hipchat.service`, `stf-notify-slack.service` | `devicehub-processor` | Slack, Telegram and webhooks are processor flags ([NOTIFICATIONS.md](../NOTIFICATIONS.md)) |
| `swagger-ui@.service` | `devicehub-api` | The spec is served at `/api/v1/swagger.json` |
| nginx in front | `nginx` | Template in `scripts/nginx.conf` |

## Steps

1. Put your settings (secret, domain, login method) into `scripts/variables.env`, and set the
   same `ZMQ_SECRET` everywhere ([bus security](../ZEROMQ_SECURITY.ru.md)).
2. Migrate the data from RethinkDB with `stf migrate-to-mongo` if you still have it.
3. Stop and disable the systemd units.
4. Start the stack as described in [docker.md](docker.md).
5. Point DNS, CI jobs and other clients at the new entry point.
