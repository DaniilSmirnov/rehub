// Package device is what every device agent shares (lib/units/base-device):
// its connection to the processor, the group lease, heartbeats, readiness and
// registration.
package device

import (
	"log/slog"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/zmq"
)

// Conn is what the transport sends on and receives from: zmq.Dealer, or a fake.
type Conn interface {
	Send(frames [][]byte) bool
	Close()
}

// Transport is a device's link to its processor (base-device/support/transport.ts
// and DeviceTransport): commands come in through the router, sends become
// events or replies.
type Transport struct {
	conn   Conn
	wire   *wire.DeviceWire
	Router *wire.Router
	log    *slog.Logger

	mu       sync.Mutex
	closed   bool
	activity []func()
	stop     chan struct{}
}

// NewTransport routes the frames of in, which closes when conn does.
func NewTransport(conn Conn, in <-chan [][]byte, log *slog.Logger) *Transport {
	t := &Transport{conn: conn, wire: wire.NewDeviceWire(), Router: wire.NewRouter(), log: log, stop: make(chan struct{})}
	go t.receive(in)
	go t.sweep()
	return t
}

// Dial connects a DEALER with the device's routing id to each processor endpoint.
func Dial(provider, serial string, endpoints []string, keys *zmq.Keys, log *slog.Logger) (*Transport, error) {
	dealer, err := zmq.NewDealer(zmq.DealerOptions{RoutingID: wire.DeviceKey(provider, serial), ProbeRouter: true, Keys: keys})
	if err != nil {
		return nil, err
	}
	for _, endpoint := range endpoints {
		log.Info("connecting to processor", "endpoint", endpoint)
		if err := dealer.Connect(endpoint); err != nil {
			dealer.Close()
			return nil, err
		}
	}
	go dealer.Run()
	return NewTransport(dealer, dealer.Frames, log), nil
}

// OnActivity registers a function called on every inbound command (the group
// keeps its lease alive with it).
func (t *Transport) OnActivity(fn func()) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.activity = append(t.activity, fn)
}

func (t *Transport) receive(in <-chan [][]byte) {
	for frames := range in {
		if wire.IsKeepalive(frames) {
			continue
		}
		kind, err := wire.Kind(frames)
		if err != nil {
			t.log.Warn("inbound framing error", "err", err)
			continue
		}
		if kind != wire.KindDevice {
			continue
		}
		command, err := t.wire.Receive(frames)
		if err != nil {
			t.log.Warn("undecodable command", "err", err)
			continue
		}
		if command == nil {
			continue
		}
		if err := t.Router.HandleDecoded(command.Channel, command.Decoded, command.Envelope); err != nil {
			t.log.Warn("unable to handle command", "err", err)
		}
		t.mu.Lock()
		activity := t.activity
		t.mu.Unlock()
		for _, fn := range activity {
			fn()
		}
	}
}

func (t *Transport) sweep() {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ticker.C:
			t.wire.Sweep()
		case <-t.stop:
			return
		}
	}
}

// Send sends envelope on channel: a reply for a command's correlation id, an
// event otherwise (wireutil.global, a group channel).
func (t *Transport) Send(channel string, envelope []byte) {
	t.mu.Lock()
	closed := t.closed
	t.mu.Unlock()
	if closed {
		return
	}
	if frames := t.wire.Send(channel, envelope); frames != nil {
		t.conn.Send(frames)
	}
}

// Close sends what is queued and closes the connection.
func (t *Transport) Close() {
	t.mu.Lock()
	if t.closed {
		t.mu.Unlock()
		return
	}
	t.closed = true
	t.mu.Unlock()
	close(t.stop)
	t.conn.Close()
}
