// Package wire is the device side of the processor protocol
// (lib/wire/frame.ts, lib/wire/device-transport.ts, lib/wire/util.ts):
// frames, reply paths, envelopes and the message router.
package wire

import (
	"bytes"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"google.golang.org/protobuf/proto"
)

// Routing kinds (frame 0)
const (
	KindDevice    = "D"
	KindBroadcast = "B"
	KindReply     = "R"
	KindEvent     = "E"
)

// CorrelationPrefix starts the transaction ids carried in Envelope.channel.
const CorrelationPrefix = "txn_"

// Global is the channel every app-side receiver listens on (wireutil.global).
const Global = "*ALL"

// DeviceKey is the routing id of a device: unique per provider and serial.
func DeviceKey(provider, serial string) string {
	return provider + "\x00" + serial
}

const (
	maxFrames     = 32
	maxFrameBytes = 8 * 1024 * 1024
)

var errMalformed = errors.New("Malformed ZMQ frames")

// Kind classifies a message as a DEALER receives it (no identity frame).
func Kind(frames [][]byte) (string, error) {
	total := 0
	for _, f := range frames {
		total += len(f)
	}
	if len(frames) > maxFrames || total > maxFrameBytes {
		return "", errors.New("ZMQ frame limits exceeded")
	}
	if len(frames) == 0 {
		return "", errMalformed
	}
	kind := string(frames[0])
	minimum := map[string]int{"D": 4, "R": 2, "B": 3, "E": 2, "A": 2, "I": 2, "S": 1, "H": 1}
	if n, ok := minimum[kind]; ok && len(frames) < n {
		return "", errMalformed
	}
	return kind, nil
}

// EncodeEvent is a device event for the processor: [E, envelope].
func EncodeEvent(envelope []byte) [][]byte {
	return [][]byte{[]byte(KindEvent), envelope}
}

// EncodeReply sends a reply back along a reply path: [R, ...path, envelope].
func EncodeReply(path [][]byte, envelope []byte) [][]byte {
	out := make([][]byte, 0, len(path)+2)
	out = append(out, []byte(KindReply))
	out = append(out, path...)
	return append(out, envelope)
}

// Command is an inbound device command.
type Command struct {
	// Envelope.channel: the correlation id, handed to handlers as their channel
	Channel  string
	Envelope []byte
	Decoded  *pb.Envelope
	// The frames had no reply path: the processor itself sent it
	Direct bool
}

type pendingPath struct {
	path      [][]byte
	expiresAt time.Time
}

// DeviceWire remembers each command's reply path and turns sends into frames,
// like DeviceWire in device-transport.ts.
type DeviceWire struct {
	mu         sync.Mutex
	ttl        time.Duration
	maxPending int
	now        func() time.Time
	paths      map[string]pendingPath
}

func NewDeviceWire() *DeviceWire {
	return &DeviceWire{ttl: 5 * time.Minute, maxPending: 10000, now: time.Now, paths: map[string]pendingPath{}}
}

// Receive reads a [D, provider, serial, ...path, envelope] command. It returns
// nil for a command to drop: expired, a repeated transaction, or too many pending.
func (w *DeviceWire) Receive(frames [][]byte) (*Command, error) {
	envelope := frames[len(frames)-1]
	decoded := &pb.Envelope{}
	if err := unmarshal.Unmarshal(envelope, decoded); err != nil {
		return nil, err
	}
	path := append([][]byte(nil), frames[3:len(frames)-1]...)
	channel := decoded.GetChannel()
	now := w.now()

	w.mu.Lock()
	defer w.mu.Unlock()
	expiresAt := now.Add(w.ttl)
	if decoded.CommandDeadline != nil {
		deadline := time.UnixMilli(int64(decoded.GetCommandDeadline()))
		if !deadline.After(now) {
			return nil, nil
		}
		if deadline.After(expiresAt) {
			expiresAt = deadline
		}
	}
	if strings.HasPrefix(channel, CorrelationPrefix) {
		// Never run the same transaction twice within the retention window
		if _, seen := w.paths[channel]; seen {
			return nil, nil
		}
		if len(w.paths) >= w.maxPending {
			w.sweepLocked(now)
			if len(w.paths) >= w.maxPending {
				return nil, nil
			}
		}
	}
	if channel != "" {
		if _, ok := w.paths[channel]; !ok && len(w.paths) >= w.maxPending {
			return nil, nil
		}
		w.paths[channel] = pendingPath{path: path, expiresAt: expiresAt}
	}
	return &Command{Channel: channel, Envelope: envelope, Decoded: decoded, Direct: len(frames) == 4}, nil
}

// Send turns a send on channel into frames: a reply for a known correlation
// id (which may get several replies), nothing for a stale one, an event else.
func (w *DeviceWire) Send(channel string, envelope []byte) [][]byte {
	w.mu.Lock()
	pending, ok := w.paths[channel]
	w.mu.Unlock()
	if ok {
		// The requester matches replies by Envelope.channel: append the field,
		// the last occurrence wins without decoding the reply
		field, _ := marshal.Marshal(&pb.Envelope{Channel: proto.String(channel)})
		withChannel := append(append([]byte(nil), envelope...), field...)
		return EncodeReply(pending.path, withChannel)
	}
	if strings.HasPrefix(channel, CorrelationPrefix) {
		return nil
	}
	return EncodeEvent(envelope)
}

// Sweep forgets reply paths past their time.
func (w *DeviceWire) Sweep() {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.sweepLocked(w.now())
}

func (w *DeviceWire) sweepLocked(now time.Time) {
	for channel, pending := range w.paths {
		if pending.expiresAt.Before(now) {
			delete(w.paths, channel)
		}
	}
}

// IsKeepalive tells the empty frames a probing ROUTER sends.
func IsKeepalive(frames [][]byte) bool {
	return len(frames) == 0 || (len(frames) == 1 && bytes.Equal(frames[0], nil))
}
