# rehub: system scheme

Ports are the defaults of the Docker Compose files (`docker-compose-prod.yaml`); `stf local`
runs everything on one host with the defaults listed in [units.md](../units.md). The bus is
described in [units.md](units.md), each unit in [units-describe.md](units-describe.md).

```mermaid
flowchart LR
    client([Browser / CI])
    nginx[nginx<br/>443]
    mn[(MongoDB<br/>replica set)]
    files[(save dir / S3)]

    subgraph app side
        app[app]
        auth[auth]
        api[api]
        ws[websocket]
        storage[storage-temp / s3]
        apk[storage-plugin-apk]
        img[storage-plugin-image]
        hub[appium-hub<br/>4723]
    end

    proxy{{proxy<br/>ROUTER 7110}}
    proc[processor<br/>ROUTER 7160]

    subgraph provider host
        prov[provider / rehub-agent]
        adb[ADB server]
        worker[device workers<br/>ports from min-port..max-port]
        papi[provider API<br/>--enable-api]
    end

    phone([Android / iOS / Tizen / VNC device])

    client -->|HTTPS| nginx
    nginx -->|/| app
    nginx -->|/auth| auth
    nginx -->|/api/v1| api
    nginx -->|/socket.io| ws
    nginx -->|/s/| storage
    nginx -->|/d/provider/port/| worker
    client -->|WebDriver| hub
    hub -->|REST| api

    api <-->|DEALER| proxy
    ws <-->|DEALER| proxy
    proc <-->|DEALER| proxy
    prov <-->|DEALER| proc
    worker <-->|DEALER| proc

    api --> mn
    ws --> mn
    auth --> mn
    proc --> mn
    worker --> mn

    storage --> files
    apk --> storage
    img --> storage
    ws -->|HTTP| storage
    worker -->|HTTP: APK download| storage

    phone --- adb
    adb --- prov
    adb --- worker
    papi --> prov
```

## What goes where

| Traffic | Path |
| --- | --- |
| Sign-in | browser → auth, which issues a JWT |
| REST calls, autotests, booking | browser or CI → api → MongoDB, and api → proxy → processor → worker for device commands |
| Device actions from the UI (input, shell, install, files) | browser ⇄ websocket (Socket.IO) ⇄ proxy ⇄ processor ⇄ worker |
| Screen video and audio | browser ⇄ worker directly, over a WebSocket (through nginx `/d/<provider>/<port>/`) |
| Device state (present, ready, owner, battery) | worker → processor → MongoDB, then broadcast back to api and websocket |
| Group schedule and broadcasts | api: `groupTasks` and `outbox` collections in MongoDB |
| Uploads | browser → storage; the worker downloads the APK from storage to install it |
