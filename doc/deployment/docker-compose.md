
# Docker Compose Deployment

Docker Compose is the recommended way to deploy **VK DeviceHub**, offering:

- Simplified orchestration
- Dependency management
- Automatic network setup

compared to manual `systemd` unit handling.

---

## Prerequisites

Make sure you have the following installed:

- Docker
- Docker Compose
- Environment configuration file: `scripts/variables.env`
- SSL certificates (automatically generated via the `omgwtfssl` container)

---

## Environment Configuration

For one host with a few devices, the [all-in-one installation](ALL_IN_ONE.md) runs everything in three containers.

All deployments read a shared environment file, `scripts/variables.env`, which is passed to Compose with `--env-file`.
Adjust the values for your installation (the file in the repository has development defaults):

```env
STF_SECRET=your_jwt_secret_here
ZMQ_SECRET=your_separate_random_bus_secret_here
STF_DOMAIN=your.domain.com
STF_PORT=443
AUTH_URL=auth/mock/
MONGODB_PORT_27017_TCP=mongodb://devicehub-mongo:27017
```

---

Generate `ZMQ_SECRET` with `openssl rand -hex 32`, store it in the environment
file, and distribute the same value to external providers. Compose refuses to
start without it. Bus ports 7110/7160 and MongoDB 27017 are published on loopback
only. See [bus security and upgrade notes](../ZEROMQ_SECURITY.ru.md).

For Kubernetes manifests, create the required Secret before applying deployments:

```bash
kubectl create secret generic devicehub-zmq --from-env-file=/secure/path/zmq.env
```

The file must contain `ZMQ_SECRET=<generated value>`. Do not commit it.

## Deployment Commands

### Start all services

```bash
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env up -d
```

### View logs

```bash
docker compose -f docker-compose-prod.yaml logs -f
```

The nginx proxy publishes ports 80 and 443. The UI is available at `https://<STF_DOMAIN>` (or `https://localhost` for a local setup).

---

## Development Deployment

The `docker-compose-dev.yaml` file provides a minimal setup for local development (only database components).

### Start development environment

```bash
docker compose -f docker-compose-dev.yaml up -d
```

This starts MongoDB (`devicehub-mongo`) in replica set mode. Run the STF units themselves with `stf local` or a local `stf` command.

---

## macOS Deployment

Docker Desktop cannot pass USB devices into containers. `docker-compose-macos.yaml` is an override for `docker-compose-prod.yaml` that:

- does not start the `adbd` container (it moves to the `linux-usb` profile);
- points the provider at the adb server on the host (`--adb-host host.docker.internal`).

Start the adb server on the Mac first, then run both files together:

```bash
adb start-server
docker compose -f docker-compose-prod.yaml -f docker-compose-macos.yaml --env-file scripts/variables.env up
```

The override needs Docker Compose 2.24 or newer (for the `!override` tag).

---

## Scaling and High Availability

Only **stateless** services can be scaled. Every service in `docker-compose-prod.yaml` sets a fixed `container_name`, and Compose does not allow `--scale` for such services. To run several replicas, remove `container_name` from the service (or copy the service under a new name with its own `container_name`) first. Then scale it as usual:

```bash
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env up -d --scale devicehub-processor=5
```

### Services that CAN be scaled (after the change above):

- `devicehub-processor` — message processing
- `devicehub-storage-plugin-apk`, `devicehub-storage-plugin-image` — storage plugins

### Services that SHOULD NOT be scaled:

- `devicehub-reaper` — single instance only
- `devicehub-api-groups-engine` — single instance only
- `devicehub-provider` — each provider publishes the fixed device port range (`12010-12100`) and must have a unique `--name`; run additional providers on separate hosts or with different port ranges
- Database and proxy services

---

> *Scale wisely: do not scale stateful services!*

## Images from GitHub Container Registry

The `Build and publish Docker image` workflow builds and pushes a Linux AMD64
image on every push to `develop`, `release`, or `master`, and on `v1.*` / `v2.*`
tags. It can also be run manually with `workflow_dispatch`.

Images use the repository namespace in lowercase: `ghcr.io/<owner>/<repository>`.
For this repository, the current development image is:

```sh
docker pull ghcr.io/daniilsmirnov/rehub:develop
```

Each build also publishes `sha-<full-commit-sha>` for a fixed revision. Branch
builds use the branch name as a tag; version tag builds use the Git tag.
Publishing uses the built-in `GITHUB_TOKEN` with `packages: write`; no additional
registry secret is required. Package visibility is configured in GitHub Packages.
