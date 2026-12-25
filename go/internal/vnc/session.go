package vnc

import (
	"errors"
	"math"
	"net"
	"strconv"
	"sync"
	"time"
)

// SessionConfig is how a session reaches the device and encodes frames.
type SessionConfig struct {
	Host           string
	Port           int
	Password       string
	Quality        int
	MaxFPS         float64
	ConnectTimeout time.Duration
}

// Session is one RFB connection per device, shared by every viewer.
type Session struct {
	cfg SessionConfig

	mu         sync.Mutex
	conn       *Conn
	fb         *Framebuffer
	ready      bool
	closed     bool
	keys       map[uint32]struct{}
	buttons    int
	x, y       int
	frameTimer *time.Timer

	// Called from the session's goroutines
	OnSize    func(width, height int)
	OnFrame   func([]byte)
	OnFailure func(error)
}

func NewSession(cfg SessionConfig) *Session {
	return &Session{cfg: cfg, keys: map[uint32]struct{}{}}
}

// Start connects in the background; OnFailure reports why it ended.
func (s *Session) Start() {
	go s.run()
}

func (s *Session) run() {
	timeout := s.cfg.ConnectTimeout
	if timeout == 0 {
		timeout = 10 * time.Second
	}
	raw, err := net.DialTimeout("tcp", net.JoinHostPort(s.cfg.Host, strconv.Itoa(s.cfg.Port)), timeout)
	if err != nil {
		s.fail(err)
		return
	}
	raw.SetDeadline(time.Now().Add(timeout))
	conn, err := Handshake(raw, s.cfg.Password)
	if err != nil {
		raw.Close()
		if ne, ok := err.(net.Error); ok && ne.Timeout() {
			err = errors.New("VNC handshake timed out")
		}
		s.fail(err)
		return
	}
	raw.SetDeadline(time.Time{})
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		raw.Close()
		return
	}
	s.conn = conn
	s.mu.Unlock()
	if err := s.resize(conn.Width, conn.Height); err != nil {
		s.fail(err)
		return
	}
	s.mu.Lock()
	s.ready = true
	s.mu.Unlock()
	if err := conn.RequestUpdate(false, 0, 0, conn.Width, conn.Height); err != nil {
		s.fail(err)
		return
	}
	err = conn.ReadUpdates(func(rects []Rect) error {
		for _, rect := range rects {
			if rect.Encoding == encodingDesktopSize {
				conn.Width, conn.Height = rect.Width, rect.Height
				if err := s.resize(rect.Width, rect.Height); err != nil {
					return err
				}
				if err := conn.RequestUpdate(false, 0, 0, rect.Width, rect.Height); err != nil {
					return err
				}
				continue
			}
			s.mu.Lock()
			err := s.fb.Apply(rect)
			s.scheduleFrame()
			s.mu.Unlock()
			if err != nil {
				return err
			}
		}
		return nil
	})
	if err == nil {
		err = errors.New("VNC connection closed")
	}
	s.fail(err)
}

func (s *Session) resize(width, height int) error {
	fb, err := NewFramebuffer(width, height)
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.fb = fb
	s.mu.Unlock()
	if s.OnSize != nil {
		s.OnSize(width, height)
	}
	return nil
}

// scheduleFrame sends at most MaxFPS frames a second; s.mu is held.
func (s *Session) scheduleFrame() {
	if s.frameTimer != nil {
		return
	}
	fps := s.cfg.MaxFPS
	if fps <= 0 {
		fps = 15
	}
	s.frameTimer = time.AfterFunc(time.Duration(float64(time.Second)/fps), func() {
		s.mu.Lock()
		s.frameTimer = nil
		if s.closed || s.fb == nil {
			s.mu.Unlock()
			return
		}
		frame, err := s.fb.JPEG(s.cfg.Quality)
		s.mu.Unlock()
		if err != nil {
			s.fail(err)
			return
		}
		if s.OnFrame != nil {
			s.OnFrame(frame)
		}
	})
}

// Ready reports whether the handshake is done.
func (s *Session) Ready() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.ready && !s.closed
}

// Refresh asks for the whole screen, for a viewer that joins a running session.
func (s *Session) Refresh() {
	s.mu.Lock()
	conn, ready := s.conn, s.ready
	s.mu.Unlock()
	if ready && conn != nil {
		conn.RequestUpdate(false, 0, 0, conn.Width, conn.Height)
	}
}

// Pointer moves to x, y (0..1 of the screen) with buttons; buttons < 0 keeps
// the current ones.
func (s *Session) Pointer(x, y float64, buttons int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.ready || s.closed || math.IsNaN(x) || math.IsNaN(y) || math.IsInf(x, 0) || math.IsInf(y, 0) {
		return
	}
	s.x = int(math.Round(math.Max(0, math.Min(1, x)) * float64(s.fb.Width-1)))
	s.y = int(math.Round(math.Max(0, math.Min(1, y)) * float64(s.fb.Height-1)))
	if buttons >= 0 {
		s.buttons = buttons
	}
	s.conn.PointerEvent(s.x, s.y, s.buttons)
}

func (s *Session) ReleasePointer() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ready && !s.closed {
		s.buttons = 0
		s.conn.PointerEvent(s.x, s.y, 0)
	}
}

func (s *Session) Key(keysym uint32, down bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.ready || s.closed {
		return
	}
	s.conn.KeyEvent(keysym, down)
	if down {
		s.keys[keysym] = struct{}{}
	} else {
		delete(s.keys, keysym)
	}
}

// Type presses and releases each keysym.
func (s *Session) Type(keysyms []uint32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.ready || s.closed {
		return
	}
	for _, keysym := range keysyms {
		s.conn.KeyEvent(keysym, true)
		s.conn.KeyEvent(keysym, false)
	}
}

// Reset releases the pointer and every held key.
func (s *Session) Reset() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.resetLocked()
}

func (s *Session) resetLocked() {
	if s.ready && !s.closed {
		s.conn.PointerEvent(s.x, s.y, 0)
		for keysym := range s.keys {
			s.conn.KeyEvent(keysym, false)
		}
	}
	s.buttons = 0
	s.keys = map[uint32]struct{}{}
}

func (s *Session) fail(err error) {
	if s.close() && s.OnFailure != nil {
		s.OnFailure(err)
	}
}

// Close ends the session without reporting a failure.
func (s *Session) Close() { s.close() }

func (s *Session) close() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return false
	}
	s.resetLocked()
	s.closed = true
	s.ready = false
	if s.frameTimer != nil {
		s.frameTimer.Stop()
		s.frameTimer = nil
	}
	if s.conn != nil {
		s.conn.Close()
	}
	return true
}
