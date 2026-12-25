package android

import (
	"context"
	"errors"
	"sync"

	"github.com/DaniilSmirnov/rehub/go/internal/screen"
)

var errUnavailable = errors.New("device audio unavailable")

const (
	audioBanner = `{"type":"audio_start","codec":"pcm-s16le","sampleRate":48000,"channels":2}`
	// Slow listeners reconnect explicitly, rather than building a stale audio queue
	maxAudioBuffered = 192000
)

// AudioRelay runs one audio-only scrcpy server per device, shared by the
// owner's tabs (screen/util/audio-relay.ts). Audio has its own WebSocket
// (?audio=1), so screen consumers stay as they are.
type AudioRelay struct {
	start func(context.Context, func(Item)) (session, error)

	mu         sync.Mutex
	clients    map[*screen.Client]struct{}
	session    session
	generation int
	starting   bool
	ready      bool
	cancel     context.CancelFunc
}

func NewAudioRelay(start func(context.Context, func(Item)) (session, error)) *AudioRelay {
	return &AudioRelay{start: start, clients: map[*screen.Client]struct{}{}}
}

func (a *AudioRelay) Add(c *screen.Client) {
	a.mu.Lock()
	a.clients[c] = struct{}{}
	if a.ready {
		c.SendText(audioBanner)
	}
	startNow := a.session == nil && !a.starting
	a.mu.Unlock()
	c.OnClose(func() {
		a.mu.Lock()
		delete(a.clients, c)
		empty := len(a.clients) == 0
		a.mu.Unlock()
		if empty {
			a.stop()
		}
	})
	if startNow {
		go a.run()
	}
}

func (a *AudioRelay) run() {
	a.mu.Lock()
	a.generation++
	generation := a.generation
	a.starting = true
	ctx, cancel := context.WithCancel(context.Background())
	a.cancel = cancel
	a.mu.Unlock()

	current := func() bool {
		a.mu.Lock()
		defer a.mu.Unlock()
		return generation == a.generation
	}
	s, err := a.start(ctx, func(item Item) {
		a.mu.Lock()
		if generation != a.generation {
			a.mu.Unlock()
			return
		}
		clients := make([]*screen.Client, 0, len(a.clients))
		for c := range a.clients {
			clients = append(clients, c)
		}
		if item.Type == ItemCodec {
			a.ready = true
		}
		a.mu.Unlock()
		if item.Type == ItemCodec {
			for _, c := range clients {
				c.SendText(audioBanner)
			}
		}
		if item.Type != ItemPacket || item.Config {
			return
		}
		payload := item.Raw[headerLength:]
		for _, c := range clients {
			if c.Buffered() > maxAudioBuffered {
				c.Close(screen.TryAgainLater, "Audio listener too slow")
				continue
			}
			c.SendBinary(payload)
		}
	})
	if err != nil {
		if current() {
			a.Close(screen.InternalError, "Device audio unavailable")
		}
		return
	}
	if !current() {
		s.Stop()
		return
	}
	a.mu.Lock()
	a.session = s
	a.starting = false
	a.mu.Unlock()
	<-s.Done()
	if current() {
		a.Close(screen.InternalError, "Device audio unavailable")
	}
}

func (a *AudioRelay) stop() {
	a.mu.Lock()
	a.generation++
	s := a.session
	cancel := a.cancel
	a.session = nil
	a.cancel = nil
	a.starting = false
	a.ready = false
	a.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	if s != nil {
		s.Stop()
	}
}

// Close stops the audio and closes every listener with code and reason.
func (a *AudioRelay) Close(code int, reason string) {
	a.stop()
	a.mu.Lock()
	clients := a.clients
	a.clients = map[*screen.Client]struct{}{}
	a.mu.Unlock()
	for c := range clients {
		c.Close(code, reason)
	}
}
