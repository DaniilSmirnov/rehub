package ios

import (
	"context"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/control"
	"github.com/DaniilSmirnov/rehub/go/internal/screen"
)

// Config is how the worker starts the iOS stream.
type Config struct {
	Serial string
	Port   int
	Secret string
	Silent bool
	// WebDriverAgent's MJPEG server, http://host:port
	MJPEGURL string
	// Attempts to reach it, a second apart
	Attempts int
}

// Drop frames for a viewer that falls behind instead of queueing them
const maxBuffered = 2 * 1024 * 1024

// Stream mirrors ios-device/plugins/screen/stream.ts, with one difference:
// every viewer shares one MJPEG connection to WebDriverAgent, which handles
// several badly, instead of opening its own.
//
// The worker keeps the WebDriverAgent session: it gets "viewer" events with
// state "start" once a viewer's stream flows and "end" once it closes.
type Stream struct {
	cfg    Config
	log    *control.Link
	leases *screen.Leases

	mu       sync.Mutex
	viewers  map[*screen.Client]bool // value: its stream started
	clients  map[*screen.Client]struct{}
	watchers map[*screen.Client]struct{}
	flowing  bool
	cancel   context.CancelFunc
}

func NewStream(cfg Config, log *control.Link, leases *screen.Leases) *Stream {
	if cfg.Attempts <= 0 {
		cfg.Attempts = 10
	}
	s := &Stream{cfg: cfg, log: log, leases: leases,
		viewers:  map[*screen.Client]bool{},
		clients:  map[*screen.Client]struct{}{},
		watchers: map[*screen.Client]struct{}{},
	}
	leases.OnChange(s.leaseChanged)
	return s
}

func (s *Stream) leaseChanged(event screen.LeaseEvent) {
	if event != screen.Join && event != screen.Leave {
		return
	}
	s.mu.Lock()
	watchers := s.watchers
	s.watchers = map[*screen.Client]struct{}{}
	var all []*screen.Client
	if s.cfg.Silent && event == screen.Leave {
		for c := range s.clients {
			all = append(all, c)
		}
	}
	s.mu.Unlock()
	for c := range watchers {
		c.Close(screen.PolicyViolation, "Automation finished")
	}
	for _, c := range all {
		c.Close(screen.PolicyViolation, "Device session ended")
	}
}

func (s *Stream) emitViewer(state string) {
	if !s.cfg.Silent {
		s.log.Emit(map[string]string{"type": "viewer", "state": state})
	}
}

// Handle serves one screen connection.
func (s *Stream) Handle(c *screen.Client) {
	s.mu.Lock()
	s.clients[c] = struct{}{}
	s.mu.Unlock()
	authed := false
	c.OnClose(func() {
		s.mu.Lock()
		delete(s.clients, c)
		delete(s.watchers, c)
		started, viewer := s.viewers[c]
		delete(s.viewers, c)
		var cancel context.CancelFunc
		if viewer && len(s.viewers) == 0 && s.cancel != nil {
			cancel = s.cancel
			s.cancel = nil
			s.flowing = false
		}
		s.mu.Unlock()
		if cancel != nil {
			cancel()
		}
		if authed && started {
			s.emitViewer("end")
		}
	})

	role := screen.DeviceAuth(c, s.cfg.Secret, s.cfg.Serial, s.leases, s.log)
	if role == "" {
		go screen.ReadText(c, func(string) {})
		return
	}
	authed = true
	s.mu.Lock()
	if role == screen.Watcher {
		s.watchers[c] = struct{}{}
	}
	s.viewers[c] = s.flowing
	startUpstream := s.cancel == nil
	if startUpstream {
		ctx, cancel := context.WithCancel(context.Background())
		s.cancel = cancel
		go s.upstream(ctx)
	}
	flowing := s.flowing
	s.mu.Unlock()
	if flowing {
		s.emitViewer("start")
	}
	screen.ReadText(c, func(string) {})
}

// upstream keeps one MJPEG connection while anyone watches.
func (s *Stream) upstream(ctx context.Context) {
	failures := 0
	for ctx.Err() == nil {
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Second):
		}
		err := s.pull(ctx)
		if ctx.Err() != nil {
			return
		}
		failures++
		s.log.Debugf("Screen stream connection failed: %v", err)
		if failures >= s.cfg.Attempts {
			s.log.Errorf("Consumer error Connection failed to WDA MJPEG port")
			s.mu.Lock()
			viewers := s.viewers
			s.mu.Unlock()
			for c := range viewers {
				c.Close(screen.InternalError, "Connection failed to WDA MJPEG port")
			}
			return
		}
	}
}

func (s *Stream) pull(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.cfg.MJPEGURL, nil)
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("MJPEG server answered %s", resp.Status)
	}
	s.mu.Lock()
	s.flowing = true
	var starting []*screen.Client
	for c, started := range s.viewers {
		if !started {
			s.viewers[c] = true
			starting = append(starting, c)
		}
	}
	s.mu.Unlock()
	for range starting {
		s.emitViewer("start")
	}
	err = ReadMJPEG(resp.Body, func(frame []byte) {
		s.mu.Lock()
		viewers := make([]*screen.Client, 0, len(s.viewers))
		for c := range s.viewers {
			viewers = append(viewers, c)
		}
		s.mu.Unlock()
		for _, c := range viewers {
			if c.Buffered() < maxBuffered {
				c.SendBinary(frame)
			}
		}
	})
	s.mu.Lock()
	s.flowing = false
	s.mu.Unlock()
	return err
}

// Close ends every connection.
func (s *Stream) Close() {
	s.mu.Lock()
	clients := s.clients
	cancel := s.cancel
	s.cancel = nil
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	for c := range clients {
		c.Terminate()
	}
}
