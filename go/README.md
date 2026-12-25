# rehub Go agent

The device agents in Go: see [doc/go-agent.md](../doc/go-agent.md) for how to run them, the plan and its phases.

Needs libzmq (`apt install libzmq3-dev`, `brew install zeromq`): the ZMQ bus goes through it
with cgo, because pure Go implementations have no CURVE.

```sh
cd go
go test ./...
go build -o ../.build/bin/rehub-agent ./cmd/rehub-agent
go build -o ../.build/bin/rehub-screen ./cmd/rehub-screen
```

`rehub-screen` serves one device's screen on its own (Android, iOS or VNC) and is driven over
stdio by whoever starts it (`internal/control`). It is there to try the screen streams against a
real device on their own; `rehub-agent` runs the same packages in-process.
