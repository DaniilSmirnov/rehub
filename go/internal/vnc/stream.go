package vnc

import (
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/auth"
	"github.com/DaniilSmirnov/rehub/go/internal/control"
	"github.com/DaniilSmirnov/rehub/go/internal/screen"
)

// Drop stale frames for slow viewers rather than growing a queue
const maxBuffered = 1024 * 1024

// Config is how the worker starts the VNC stream.
type Config struct {
	Serial       string
	Port         int
	Secret       string
	PingInterval time.Duration
	Session      SessionConfig
}

// Stream mirrors vnc-device/plugins/screen/stream.ts: the lease holder's
// viewers share one session, input comes from the worker.
type Stream struct {
	cfg    Config
	log    *control.Link
	leases *screen.Leases

	mu      sync.Mutex
	session *Session
	viewers map[*screen.Client]struct{}
	clients map[*screen.Client]struct{}
	stopped bool
}

func NewStream(cfg Config, log *control.Link, leases *screen.Leases) *Stream {
	s := &Stream{cfg: cfg, log: log, leases: leases,
		viewers: map[*screen.Client]struct{}{}, clients: map[*screen.Client]struct{}{}}
	leases.OnChange(func(event screen.LeaseEvent) {
		if event == screen.Leave {
			s.revoke()
		}
	})
	return s
}

func (s *Stream) revoke() {
	s.mu.Lock()
	viewers := s.viewers
	s.viewers = map[*screen.Client]struct{}{}
	session := s.session
	s.session = nil
	s.mu.Unlock()
	for c := range viewers {
		c.Close(screen.PolicyViolation, "Device ownership ended")
	}
	if session != nil {
		session.Close()
	}
}

// Session is the running session, or nil; input commands go to it.
func (s *Stream) Session() *Session {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.session
}

func (s *Stream) startSession() {
	session := NewSession(s.cfg.Session)
	session.OnSize = func(width, height int) {
		s.log.Emit(map[string]any{"type": "size", "width": width, "height": height})
	}
	session.OnFrame = func(frame []byte) {
		s.mu.Lock()
		viewers := make([]*screen.Client, 0, len(s.viewers))
		for c := range s.viewers {
			viewers = append(viewers, c)
		}
		s.mu.Unlock()
		for _, c := range viewers {
			if c.Open() && c.Buffered() < maxBuffered {
				sent := c.SendBinary(frame)
				go func() {
					if err := <-sent; err != nil {
						c.Terminate()
					}
				}()
			}
		}
	}
	session.OnFailure = func(err error) {
		s.log.Warnf("VNC session ended for %s: %v", s.cfg.Serial, err)
		s.mu.Lock()
		if s.session != session {
			s.mu.Unlock()
			return
		}
		viewers := s.viewers
		s.viewers = map[*screen.Client]struct{}{}
		s.session = nil
		s.mu.Unlock()
		for c := range viewers {
			c.Close(screen.InternalError, "VNC connection failed; reconnect to retry")
		}
	}
	s.session = session
	session.Start()
}

// Handle serves one screen connection.
func (s *Stream) Handle(c *screen.Client) {
	s.mu.Lock()
	s.clients[c] = struct{}{}
	s.mu.Unlock()
	go s.ping(c)
	c.OnClose(func() {
		s.mu.Lock()
		delete(s.clients, c)
		_, wasViewer := s.viewers[c]
		delete(s.viewers, c)
		session := s.session
		var stop *Session
		if len(s.viewers) == 0 && session != nil {
			stop = session
			s.session = nil
		}
		s.mu.Unlock()
		if wasViewer && session != nil {
			session.Reset()
		}
		if stop != nil {
			stop.Close()
		}
	})
	go screen.ReadText(c, func(string) {})

	if err := s.authenticate(c); err != nil {
		if c.Open() {
			screen.Reject(c, "Authentication failed", "Authentication failed")
		}
		s.log.Warnf("Screen connection rejected for %s: %v", s.cfg.Serial, err)
		return
	}
	s.mu.Lock()
	if s.stopped || !c.Open() {
		s.mu.Unlock()
		return
	}
	s.viewers[c] = struct{}{}
	c.SendText(screen.AuthMessage(true, "Authentication successful"))
	if s.session == nil {
		s.startSession()
		s.mu.Unlock()
		return
	}
	session := s.session
	s.mu.Unlock()
	session.Refresh()
}

type authError string

func (e authError) Error() string { return string(e) }

func (s *Stream) authenticate(c *screen.Client) error {
	user, err := auth.Decode(screen.Token(c), s.cfg.Secret, time.Now())
	if err != nil || user.Email == "" {
		return authError("Authentication token required")
	}
	lease := s.leases.Get()
	if lease == nil {
		// A screen may connect just before its group command arrives
		select {
		case <-time.After(time.Second):
		case <-c.Done():
			return authError("connection closed")
		}
		lease = s.leases.Get()
	}
	if lease == nil {
		return authError("no group")
	}
	if lease.Email != user.Email {
		return authError("Device used by another user")
	}
	return nil
}

// ping checks the viewer answers; one that does not is dropped.
func (s *Stream) ping(c *screen.Client) {
	interval := s.cfg.PingInterval
	if interval <= 0 {
		interval = 30 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-c.Done():
			return
		case <-ticker.C:
			if err := c.Ping(interval); err != nil {
				c.Terminate()
				return
			}
		}
	}
}

// Close ends every connection and the session.
func (s *Stream) Close() {
	s.mu.Lock()
	s.stopped = true
	clients := s.clients
	session := s.session
	s.session = nil
	s.mu.Unlock()
	for c := range clients {
		c.Terminate()
	}
	if session != nil {
		session.Close()
	}
}
