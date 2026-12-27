# Running rehub on Kubernetes

[Русская версия](kubernetes.ru.md) · [Choosing a way to deploy](DEPLOYMENT.md) · [Docker Compose](docker.md)

The manifests in [`deploy/k8s`](../../deploy/k8s) run the same units as the
[full Compose installation](docker.md#full-installation), as plain Kubernetes objects put
together with kustomize (built into `kubectl`). There is no Helm chart: everything you can
change is in two small files, `config.env` and `kustomization.yaml`.

## Contents

- [What you get](#what-you-get)
- [Requirements](#requirements)
- [1. Get the manifests](#1-get-the-manifests)
- [2. Settings](#2-settings)
- [3. Secrets](#3-secrets)
- [4. Nodes with devices](#4-nodes-with-devices)
- [5. Apply](#5-apply)
- [6. Open it to users](#6-open-it-to-users)
- [7. Check that it works](#7-check-that-it-works)
- [Keeping your changes: an overlay](#keeping-your-changes-an-overlay)
- [Real logins](#real-logins)
- [Remote debugging with adb connect](#remote-debugging-with-adb-connect)
- [Devices outside the cluster](#devices-outside-the-cluster)
- [Go device agent](#go-device-agent)
- [Your own MongoDB](#your-own-mongodb)
- [Updating](#updating)
- [Backups and restore](#backups-and-restore)
- [Scaling](#scaling)
- [Removing](#removing)
- [Troubleshooting](#troubleshooting)

## What you get

```mermaid
flowchart LR
    user([Browser]) -- HTTPS --> ingress[Ingress or LoadBalancer]
    ingress --> gw[rehub-gateway<br/>nginx :8080]
    subgraph ns[namespace rehub]
        gw --> app[rehub-app] & auth[rehub-auth] & api[rehub-api] & ws[rehub-websocket] & st[rehub-storage-*]
        api & ws --> proxy[rehub-proxy :7110]
        processor[rehub-processor :7160] --> proxy
        mongo[(rehub-mongo-0)]
        subgraph node[Node with USB devices, host network]
            prov[rehub-provider-N] --> adbd[adbd] --> usb[[USB]]
        end
        prov --> processor
        gw -- "/d/rehub-provider-N/port/" --> prov
    end
```

| File | Objects |
|---|---|
| `namespace.yaml` | Namespace `rehub`, allowed to run privileged pods (the ADB container needs it) |
| `config.env` | Settings, turned into the ConfigMap `rehub-config` |
| `mongo.yaml` | MongoDB 7 as a one-member replica set: StatefulSet `rehub-mongo` with a 10 Gi volume |
| `bus.yaml` | `rehub-proxy` (7110) and `rehub-processor` (7160) |
| `units.yaml` | `rehub-app`, `rehub-auth`, `rehub-api`, `rehub-websocket`. The app's init containers set up the replica set and run `stf migrate` |
| `storage.yaml` | `rehub-storage-temp` with a 20 Gi volume, `rehub-storage-plugin-apk`, `rehub-storage-plugin-image` |
| `gateway.yaml`, `nginx.conf` | `rehub-gateway`: nginx that routes everything, like nginx in Compose |
| `provider.yaml` | StatefulSet `rehub-provider`: one pod per node with devices, each with an ADB server and a provider |
| `ingress.example.yaml` | An Ingress to copy and adapt; not applied by default |

## Requirements

- Kubernetes 1.27 or newer, `kubectl` of a matching version. Tested on k3s 1.32.
- **x86-64 nodes**: the image is built for `linux/amd64` only.
- A default StorageClass for the two volumes (`kubectl get storageclass` shows one marked
  `(default)`), or set `storageClassName` yourself.
- An Ingress controller or a LoadBalancer for users to reach rehub over HTTPS.
- For each machine with USB devices: a Linux node where privileged pods with the host network
  are allowed, and nothing else listening on ports 5037 and 12010-12100.

Devices need USB debugging turned on. Root is not needed.

## 1. Get the manifests

```bash
git clone https://github.com/DaniilSmirnov/rehub.git
cd rehub
git checkout v1.6.0
```

Choose the image. `kustomization.yaml` uses `develop`; for a farm people depend on, pin a
release:

```bash
cd deploy/k8s
kubectl kustomize . >/dev/null   # checks that kustomize can read the folder
sed -i 's/newTag: develop/newTag: v1.6.0/' kustomization.yaml
```

To keep your settings out of the repository, see [overlays](#keeping-your-changes-an-overlay);
for a first try, editing in place is fine.

## 2. Settings

Edit `deploy/k8s/config.env`:

| Variable | Example | Meaning |
|---|---|---|
| `REHUB_PUBLIC_URL` | `https://farm.example.com` | Address users open, no trailing slash. Used in the login redirects |
| `REHUB_SCREEN_WS_URL` | `wss://farm.example.com` | The same host for device screens: `wss://` with `https://`, `ws://` with `http://` |
| `REHUB_AUTH_PATH` | `auth/mock/` | Login page: `auth/mock/`, `auth/ldap/`, `auth/oauth/`, `auth/openid/`, `auth/saml/`, or `auth/` with several methods |
| `MONGODB_PORT_27017_TCP` | `mongodb://rehub-mongo-0.rehub-mongo:27017/?replicaSet=rehub-rs` | MongoDB address |
| `MONGODB_DB_NAME` | `stf` | Database name; keep it when moving data from Compose |

Every variable here reaches every unit, so unit flags can be set here too with the `DH_` prefix:
`DH_LDAP_URL=ldaps://ldap.example.com` is `--ldap-url`.

For a first look without a domain, use `http://localhost:8080` and `ws://localhost:8080` and
[port-forward](#6-open-it-to-users).

## 3. Secrets

Create the namespace and the Secret `rehub-secrets` with these keys. Each is generated once; give
the same `ZMQ_SECRET` to any provider outside the cluster.

```bash
kubectl apply -f namespace.yaml
kubectl -n rehub create secret generic rehub-secrets \
    --from-literal=STF_SECRET="$(openssl rand -hex 32)" \
    --from-literal=ZMQ_SECRET="$(openssl rand -hex 32)" \
    --from-literal=BASIC_AUTH_USERNAME=rehub \
    --from-literal=BASIC_AUTH_PASSWORD="$(openssl rand -hex 16)"
```

- `STF_SECRET` signs login tokens. Anyone who knows it can sign in as anyone.
- `ZMQ_SECRET` encrypts the bus between units and providers (CURVE).
- `BASIC_AUTH_USERNAME`, `BASIC_AUTH_PASSWORD` guard the default mock login, which signs anyone
  in as any user. The browser asks for them before the login page. Not needed once `rehub-auth`
  runs a real login method.

Keep a copy somewhere safe (a password manager, Vault, SOPS). If you manage secrets with
External Secrets or Sealed Secrets, create a Secret with the same name and keys.

Passwords for logins (LDAP bind password, OAuth client secret) can go into the same Secret: every
unit reads all its keys as environment variables.

## 4. Nodes with devices

The provider runs only on nodes labelled `rehub.io/devices=true`, at most one per node. Plug the
devices into those machines, then:

```bash
kubectl label node lab-node-1 rehub.io/devices=true
kubectl label node lab-node-2 rehub.io/devices=true
```

Set `replicas` in `provider.yaml` to the number of labelled nodes (it is 1). Pods are named
`rehub-provider-0`, `rehub-provider-1`, ...; that name is also the provider's name in the UI.

The provider pod uses the node's network, because each device takes two ports from
12010-12100 on the node: one for its screen, one for `adb connect`. Its `adbd` container is
privileged and mounts `/dev/bus/usb` of the node.

No devices yet? Skip the labels: the provider pod stays `Pending` and everything else works.

## 5. Apply

```bash
kubectl apply -k deploy/k8s
kubectl -n rehub get pods -w
```

In a minute or two every pod is `Running` and ready:

```
rehub-api-...                    1/1   Running
rehub-app-...                    1/1   Running
rehub-auth-...                   1/1   Running
rehub-gateway-...                1/1   Running
rehub-mongo-0                    1/1   Running
rehub-processor-...              1/1   Running
rehub-provider-0                 2/2   Running
rehub-proxy-...                  1/1   Running
rehub-storage-plugin-apk-...     1/1   Running
rehub-storage-plugin-image-...   1/1   Running
rehub-storage-temp-...           1/1   Running
rehub-websocket-...              1/1   Running
```

`rehub-app` waits in `Init:0/2` until MongoDB is up, then initialises the replica set and the
database. Other units may restart once or twice while MongoDB starts; that is expected.

After changing `config.env`, apply again: kustomize gives the ConfigMap a new name, so the pods
that use it restart by themselves.

## 6. Open it to users

The gateway is the only entry point: Service `rehub-gateway`, port 80. TLS is terminated in front
of it.

**First look, from your computer:**

```bash
kubectl -n rehub port-forward svc/rehub-gateway 8080:80
```

Open `http://localhost:8080` (with `REHUB_PUBLIC_URL=http://localhost:8080` and
`REHUB_SCREEN_WS_URL=ws://localhost:8080` in `config.env`).

**With an Ingress** (recommended): copy `ingress.example.yaml`, set the host, the
`ingressClassName` and the TLS secret, and apply it:

```bash
cp deploy/k8s/ingress.example.yaml ingress.yaml
# edit host, ingressClassName, secretName
kubectl -n rehub apply -f ingress.yaml
```

The example is for ingress-nginx with cert-manager. With another controller keep the idea: pass
WebSockets through, allow uploads of 2 GB, and keep idle connections open for an hour (screens
stay open the whole session). Without cert-manager, create the TLS secret yourself:

```bash
kubectl -n rehub create secret tls rehub-tls --cert=fullchain.pem --key=privkey.pem
```

**With a LoadBalancer**: change the Service type in a patch (see
[overlays](#keeping-your-changes-an-overlay)) and terminate TLS on the load balancer.

## 7. Check that it works

```bash
curl -o /dev/null -w '%{http_code}\n' https://farm.example.com/                 # 200
curl -o /dev/null -w '%{http_code}\n' https://farm.example.com/auth/mock/       # 200
curl -o /dev/null -w '%{http_code}\n' https://farm.example.com/api/v1/devices   # 401: up, wants a login
```

Open the address in a browser. With the mock login, sign in as `administrator@fakedomain.com`
for administrator rights. Plug in a device, accept *Allow USB debugging* on it, and check:

```bash
kubectl -n rehub exec rehub-provider-0 -c adbd -- adb devices
kubectl -n rehub logs rehub-provider-0 -c provider --tail 50
```

## Keeping your changes: an overlay

Instead of editing `deploy/k8s`, keep a folder of your own (in your infrastructure repository)
that points at it and lists only what differs. Updates then come in with `git pull`.

```
farm/
  kustomization.yaml
  config.env
  ingress.yaml
```

```yaml
# farm/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - ../rehub/deploy/k8s     # or https://github.com/DaniilSmirnov/rehub//deploy/k8s?ref=v1.6.0
  - ingress.yaml
namespace: rehub
configMapGenerator:
  - name: rehub-config
    behavior: replace
    envs:
      - config.env
images:
  - name: ghcr.io/daniilsmirnov/rehub
    newTag: v1.6.0
patches:
  # Three nodes with devices
  - target: {kind: StatefulSet, name: rehub-provider}
    patch: |
      - op: replace
        path: /spec/replicas
        value: 3
```

Apply it with `kubectl apply -k farm/`. The examples below are patches for this file.

## Real logins

The default `rehub-auth` runs the mock login: anyone can sign in by typing an e-mail. Replace it
before giving the address to other people. For LDAP, add the passwords to the Secret:

```bash
kubectl -n rehub patch secret rehub-secrets --type merge \
    -p '{"stringData":{"DH_LDAP_BIND_CREDENTIALS":"<password>"}}'
```

and patch the arguments in your overlay:

```yaml
patches:
  - target: {kind: Deployment, name: rehub-auth}
    patch: |
      - op: replace
        path: /spec/template/spec/containers/0/args
        value:
          - stf
          - auth
          - --strategy
          - ldap
          - --port
          - "3000"
          - --app-url
          - $(REHUB_PUBLIC_URL)
          - --secret
          - $(STF_SECRET)
          - --ldap-url
          - ldaps://ldap.example.com
          - --ldap-bind-dn
          - cn=rehub,ou=services,dc=example,dc=com
          - --ldap-search-dn
          - ou=people,dc=example,dc=com
          - --ldap-search-field
          - uid
```

and set `REHUB_AUTH_PATH=auth/ldap/` in `config.env`. OAuth2, OpenID and SAML work the same way
(`--strategy oauth2` with `DH_OAUTH_CLIENT_SECRET` in the Secret; the callback is
`<REHUB_PUBLIC_URL>/auth/oauth/callback`). Every method: [Auth.md](../Auth.md).

## Remote debugging with adb connect

The UI can show `adb connect <host>:<port>` for a device, so developers use it from their own
computer. The host is the node's IP (`--public-ip $(NODE_IP)` in `provider.yaml`) and the port
is from 12010-12100. For this to work:

- users' computers must reach the node's IP on 12010-12100 (firewall, security groups);
- if users know the nodes by name rather than IP, replace `$(NODE_IP)` with the name in a patch
  (one StatefulSet per node then, or a DNS name that resolves per node).

Screens do not need this: they go through the gateway.

## Devices outside the cluster

A machine that is not a node (a Mac with iPhones, a host in another office) can still serve
devices, with [`docker-compose-provider.yaml`](docker.md#devices-on-other-hosts) or a provider run
by hand. It needs:

1. The processor's port 7160 from outside the cluster. Add a Service in your overlay:

   ```yaml
   apiVersion: v1
   kind: Service
   metadata:
     name: rehub-processor-external
   spec:
     type: LoadBalancer        # or NodePort
     selector:
       app.kubernetes.io/name: rehub-processor
     ports:
       - port: 7160
   ```

   and allow 7160 only from the provider hosts (`loadBalancerSourceRanges` or a firewall).
2. The same `STF_SECRET` and `ZMQ_SECRET` as in `rehub-secrets`.
3. For screens through the gateway, the provider's name added to the map in `nginx.conf` and a
   matching `location` that proxies to that host, or screens served by the provider host itself
   over its own TLS. The map in `nginx.conf` only lets `rehub-provider-N` through.

## Go device agent

To run the Go provider (`rehub-agent`, already in the image) instead of `stf provider`, patch the
provider container:

```yaml
patches:
  - target: {kind: StatefulSet, name: rehub-provider}
    patch: |
      - op: replace
        path: /spec/template/spec/containers/1/args
        value:
          - rehub-agent
          - -name
          - $(POD_NAME)
          - -adb-host
          - 127.0.0.1
          - -cleanup=false
          - -connect-processor
          - tcp://rehub-processor:7160
          - -storage-url
          - http://rehub-storage-plugin-apk:3000/
          - -public-ip
          - $(NODE_IP)
          - -min-port
          - "12010"
          - -max-port
          - "12100"
          - -heartbeat-interval
          - "10000"
          - -screen-ws-url-pattern
          - $(REHUB_SCREEN_WS_URL)/d/$(POD_NAME)/<%= publicPort %>/
          - -secret
          - $(STF_SECRET)
          - -resources-root
          - /app
```

Details: [go-agent.md](../go-agent.md).

## Your own MongoDB

To use a MongoDB you already run (an operator, Atlas, a managed service): it must be a replica
set. Remove `mongo.yaml` from `resources` (in an overlay: a patch with `$patch: delete` for the
StatefulSet and the Service) and set `MONGODB_PORT_27017_TCP` to its URI, with the user and
password if needed. Remove the `mongo-replica-set` init container from `rehub-app` too: it
initialises the bundled MongoDB only.

## Updating

1. [Back up the database](#backups-and-restore) and read the release notes.
2. Change the tag (`newTag` in `kustomization.yaml` or in your overlay) and apply:

   ```bash
   kubectl apply -k deploy/k8s
   kubectl -n rehub rollout status deploy/rehub-app
   ```

The new `rehub-app` pod runs `stf migrate` in its init container before it starts, so the
database is updated first. `rehub-proxy`, `rehub-processor` and
`rehub-storage-temp` are replaced with `Recreate`: a short pause in device control during the
update is expected. Update providers outside the cluster to the same version.

## Backups and restore

```bash
kubectl -n rehub exec rehub-mongo-0 -- mongodump --archive --gzip --db stf > rehub-$(date +%F).gz
kubectl -n rehub exec -i rehub-mongo-0 -- mongorestore --archive --gzip --drop < rehub-2026-12-26.gz
```

Run the first one from a CronJob or your backup tool for regular backups; the volume snapshots
of your storage work too. Moving from Compose: take the backup with the
[Compose command](docker.md#backups-and-restore) and restore it here.

## Scaling

- Can have more replicas: `rehub-app`, `rehub-auth`, `rehub-api`, `rehub-storage-plugin-apk`,
  `rehub-storage-plugin-image`. The api replicas share the group schedule and relay change events
  one at a time (leases in MongoDB), so each booking transition happens once.
- Keep one: `rehub-proxy`, `rehub-processor` (providers connect to one processor address),
  `rehub-storage-temp` (files on a ReadWriteOnce volume), `rehub-mongo`,
  `rehub-websocket`.
- More devices: more nodes with the label and a higher `replicas` of `rehub-provider`.

## Removing

```bash
kubectl delete -k deploy/k8s
```

This deletes the namespace with everything in it, including the volumes and the database. To
keep the data, back it up first.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Pods in `CreateContainerConfigError` | The Secret `rehub-secrets` is missing or lacks a key: [Secrets](#3-secrets) |
| `rehub-provider-0` is `Pending` | No node has the label `rehub.io/devices=true`, or there are more replicas than labelled nodes |
| `rehub-provider-0` is refused with `violates PodSecurity` | The namespace label `pod-security.kubernetes.io/enforce: privileged` was removed or your cluster policy forbids privileged pods there |
| Pods `Pending` with `unbound PersistentVolumeClaims` | No default StorageClass: set `storageClassName` in `mongo.yaml` and `storage.yaml` |
| `rehub-app` stuck in `Init:0/2` | MongoDB is not up: `kubectl -n rehub logs rehub-app-... -c mongo-replica-set`, `kubectl -n rehub describe pod rehub-mongo-0` |
| `rehub-gateway` restarts with `host not found in upstream` | It started before the Services existed; it recovers by itself. If not, check `kubectl -n rehub get svc` |
| Login page reloads or sends you to the wrong host | `REHUB_PUBLIC_URL` does not match the address in the browser |
| Screen stays black | Open the browser console: `wss://.../d/rehub-provider-0/<port>/` must connect. 403 means the name or port is outside the gateway's allow list; 502 means the gateway cannot reach the node on that port |
| Gateway logs `could not be resolved` for screens | The cluster DNS is not `kube-dns.kube-system`: set the `resolver` in `nginx.conf`. If you deployed into another namespace, change `rehub` in the screen `proxy_pass` too |
| `exec format error` | The node is ARM; the image is amd64 only |
| Device missing | `kubectl -n rehub exec rehub-provider-0 -c adbd -- adb devices`: `unauthorized` means accept the prompt on the phone |

Logs of all units at once: `kubectl -n rehub logs -l app.kubernetes.io/part-of=rehub --all-containers --tail 20`.
