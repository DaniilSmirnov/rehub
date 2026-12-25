package android

import "sync"

// H264Relay fans the scrcpy H.264 stream out to the screen clients
// (the same rules as screen/util/h264relay.ts).
//
// A decoder can only start on a key frame, and only skip whole groups of
// pictures. So:
//   - a client that joins mid-stream gets the session and config packets and
//     the packets since the last key frame;
//   - a client whose socket backs up stops receiving until the next key frame,
//     instead of queueing a growing delay.
type H264Relay struct {
	mu          sync.Mutex
	maxBuffered int64
	session     []byte
	config      []byte
	gop         [][]byte
	clients     map[string]*relayState
}

// RelayClient is where the relay sends; screen.Client satisfies it.
type RelayClient interface {
	SendBinary(data []byte) <-chan error
	Buffered() int64
}

type relayState struct {
	client RelayClient
	// Decodes the current group of pictures: may receive its next delta frame
	synced bool
}

const (
	// Bytes queued on a socket past which the client waits for the next key frame
	DefaultMaxBuffered = 2 * 1024 * 1024
	// Packets kept for joining clients; past it they wait for the next key frame
	maxGOPPackets = 600
)

func NewH264Relay(maxBuffered int64) *H264Relay {
	return &H264Relay{maxBuffered: maxBuffered, clients: map[string]*relayState{}}
}

func (r *H264Relay) Add(id string, client RelayClient) {
	r.mu.Lock()
	defer r.mu.Unlock()
	state := &relayState{client: client}
	r.clients[id] = state
	if r.session != nil {
		client.SendBinary(r.session)
	}
	if r.config != nil {
		client.SendBinary(r.config)
	}
	if len(r.gop) > 0 {
		for _, packet := range r.gop {
			client.SendBinary(packet)
		}
		state.synced = true
	}
}

func (r *H264Relay) Remove(id string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.clients, id)
}

// Reset forgets the stream: the producer stopped and the next one starts from scratch.
func (r *H264Relay) Reset() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.session = nil
	r.config = nil
	r.gop = nil
	for _, state := range r.clients {
		state.synced = false
	}
}

func (r *H264Relay) Push(item Item) {
	r.mu.Lock()
	defer r.mu.Unlock()
	switch item.Type {
	case ItemSession:
		// A new capture session (rotation, resize) restarts with config + key frame
		r.session = item.Raw
		r.config = nil
		r.gop = nil
		for _, state := range r.clients {
			state.synced = false
			state.client.SendBinary(item.Raw)
		}
	case ItemPacket:
		switch {
		case item.Config:
			r.config = item.Raw
			for _, state := range r.clients {
				state.client.SendBinary(item.Raw)
			}
		case item.KeyFrame:
			r.gop = [][]byte{item.Raw}
			for _, state := range r.clients {
				if state.client.Buffered() > r.maxBuffered {
					state.synced = false
					continue
				}
				state.synced = true
				state.client.SendBinary(item.Raw)
			}
		default:
			if len(r.gop) > 0 {
				if len(r.gop) < maxGOPPackets {
					r.gop = append(r.gop, item.Raw)
				} else {
					r.gop = nil
				}
			}
			for _, state := range r.clients {
				if !state.synced {
					continue
				}
				if state.client.Buffered() > r.maxBuffered {
					state.synced = false
					continue
				}
				state.client.SendBinary(item.Raw)
			}
		}
	}
}
