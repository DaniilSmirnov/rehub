// Package device is what every device agent shares (lib/units/base-device):
// its connection to the processor, the group lease, heartbeats, readiness and
// registration.
package device

import (
	"log/slog"
	"sync"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/anypb"

	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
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
	silent   *Silent
}

// Silent is the silent device the transport serves, nil for a regular one.
func (t *Transport) Silent() *Silent {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.silent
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
		if !t.admit(command) {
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
	frames := t.wire.Send(channel, envelope)
	if frames == nil {
		return
	}
	if silent := t.Silent(); silent != nil {
		var decoded pb.Envelope
		if err := unmarshal.Unmarshal(frames[len(frames)-1], &decoded); err == nil {
			forward := decoded.GetMessage() == nil || silent.observe(decoded.GetMessage())
			// The state went out as a snapshot; intros, ready, absent and replies still go
			if !forward && string(frames[0]) == wire.KindEvent {
				return
			}
			decoded.SilentEvent = silent.context()
			if out, err := marshal.Marshal(&decoded); err == nil {
				frames[len(frames)-1] = out
			}
		}
	}
	t.conn.Send(frames)
}

var (
	unmarshal = proto.UnmarshalOptions{AllowPartial: true, DiscardUnknown: true}
	marshal   = proto.MarshalOptions{AllowPartial: true}
)

// admit answers silent-device requests and drops commands a silent device's
// lease does not cover. It tells whether the router should see the command.
func (t *Transport) admit(command *wire.Command) bool {
	message := command.Decoded.GetMessage()
	if message == nil {
		return t.Silent() == nil
	}
	is := func(example proto.Message) bool { return message.MessageIs(example) }
	silent := t.Silent()
	if is(&pb.DescribeSilentDevice{}) || (silent != nil && (is(&pb.AcquireSilentDevice{}) || is(&pb.ReleaseSilentDevice{}))) {
		go t.handleSilent(command)
		return false
	}
	if silent == nil {
		return true
	}
	// Only the processor's own registration and probe skip the lease check
	if command.Direct && (is(&pb.DeviceRegisteredMessage{}) || is(&pb.ProbeMessage{})) {
		return true
	}
	err := error(SilentError("not_owner"))
	if !is(&pb.GroupMessage{}) && !is(&pb.UngroupMessage{}) {
		err = silent.Authorize(command.Decoded.GetSilentCommand())
	}
	if err != nil {
		if command.Channel != "" {
			t.Send(command.Channel, wire.NewReplier(silent.serial).Fail("not_owner", nil))
		}
		return false
	}
	return true
}

func (t *Transport) handleSilent(command *wire.Command) {
	silent := t.Silent()
	serial := ""
	if silent != nil {
		serial = silent.serial
	}
	reply := wire.NewReplier(serial)
	result, err := func() (any, error) {
		if silent == nil {
			return nil, errNotSilent
		}
		m, err := anypb.UnmarshalNew(command.Decoded.GetMessage(), unmarshal)
		if err != nil {
			return nil, err
		}
		switch m := m.(type) {
		case *pb.DescribeSilentDevice:
			device, err := silent.Describe(m.GetActor())
			if err != nil {
				return nil, err
			}
			return map[string]any{"device": device}, nil
		case *pb.AcquireSilentDevice:
			return silent.Acquire(m.GetActor(), m.GetInstanceId())
		}
		if err := silent.Authorize(command.Decoded.GetSilentCommand()); err != nil {
			return nil, err
		}
		return nil, silent.Release("ungroup_request")
	}()
	if err != nil {
		t.Send(command.Channel, reply.Fail(err.Error(), nil))
		return
	}
	t.Send(command.Channel, reply.Okay("success", result))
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
