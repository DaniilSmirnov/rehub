package screen

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/auth"
	"github.com/DaniilSmirnov/rehub/go/internal/control"
	"github.com/coder/websocket"
)

// Close codes and texts the UI knows.
const (
	PolicyViolation = 1008
	InternalError   = 1011
	TryAgainLater   = 1013
)

const tokenPrefix = "access_token."

// Server accepts screen WebSockets on one port and hands each one to Handle.
type Server struct {
	Log    *control.Link
	Handle func(c *Client)
	srv    *http.Server
}

// Listen binds port. Handle runs in its own goroutine per connection.
func (s *Server) Listen(port int) (net.Listener, error) {
	listener, err := net.Listen("tcp", net.JoinHostPort("", itoa(port)))
	if err != nil {
		return nil, err
	}
	s.srv = &http.Server{Handler: http.HandlerFunc(s.serve), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		if err := s.srv.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			s.Log.Errorf("screen server failed: %v", err)
		}
	}()
	return listener, nil
}

func (s *Server) Close() {
	if s.srv != nil {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		s.srv.Shutdown(ctx)
	}
}

func (s *Server) serve(w http.ResponseWriter, r *http.Request) {
	opts := &websocket.AcceptOptions{
		// Tokens authenticate the stream; like ws, any origin may connect
		InsecureSkipVerify: true,
		CompressionMode:    websocket.CompressionDisabled,
	}
	// ws answers with the first protocol the client offers: the token
	if offered := offeredProtocols(r); len(offered) > 0 {
		opts.Subprotocols = offered[:1]
	}
	conn, err := websocket.Accept(w, r, opts)
	if err != nil {
		return
	}
	conn.SetReadLimit(1 << 20)
	c := newClient(newID(), conn, r.URL.Query())
	s.Handle(c)
}

func offeredProtocols(r *http.Request) []string {
	var out []string
	for _, header := range r.Header.Values("Sec-WebSocket-Protocol") {
		for _, p := range strings.Split(header, ",") {
			if p = strings.TrimSpace(p); p != "" {
				out = append(out, p)
			}
		}
	}
	return out
}

// Token is the screen token the client sent as its subprotocol.
func Token(c *Client) string {
	protocol := c.Conn.Subprotocol()
	if !strings.HasPrefix(protocol, tokenPrefix) {
		return ""
	}
	return protocol[len(tokenPrefix):]
}

// AuthMessage is the JSON the UI waits for after connecting.
func AuthMessage(ok bool, message string) string {
	kind := "auth_error"
	if ok {
		kind = "auth_success"
	}
	return `{"type":"` + kind + `","message":` + quote(message) + `}`
}

// Reject sends auth_error and closes with a policy violation.
func Reject(c *Client, message, reason string) {
	c.SendText(AuthMessage(false, message))
	c.Close(PolicyViolation, reason)
}

// DeviceAuth checks a connection the way the Android and iOS streams do:
// a missing or bad token is refused at once; then the lease is read after a
// short pause (the group may land right after the screen connects) and once
// more a second later when there is none yet. It returns the role, or "" once
// the client was refused.
func DeviceAuth(c *Client, secret, serial string, leases *Leases, log *control.Link) Role {
	user, err := auth.Decode(Token(c), secret, time.Now())
	if err != nil {
		log.Warnf("WebSocket connection attempt without token")
		Reject(c, "Authentication token required", "Authentication token required")
		return ""
	}
	for attempt := 0; ; attempt++ {
		if !sleep(c, 200*time.Millisecond) {
			return ""
		}
		lease := leases.Get()
		if lease == nil {
			if attempt == 0 {
				if !sleep(c, time.Second) {
					return ""
				}
				continue
			}
			log.Errorf("WebSocket authentication error for device %s: no group", serial)
			Reject(c, "Authentication error", "Authentication error")
			return ""
		}
		role := RoleFor(user, serial, lease)
		if role == "" {
			log.Warnf("WebSocket authentication failed for device %s: Device used by another user", serial)
			Reject(c, "Device used by another user", "Authentication failed")
			return ""
		}
		c.Role = role
		log.Infof("WebSocket authenticated for device %s as %s", serial, role)
		c.SendText(AuthMessage(true, "Authentication successful"))
		return role
	}
}

func sleep(c *Client, d time.Duration) bool {
	select {
	case <-time.After(d):
		return true
	case <-c.Done():
		return false
	}
}

// ReadText calls handle with each message, as text, until the connection
// ends; then the client is terminated.
func ReadText(c *Client, handle func(string)) {
	defer c.Terminate()
	for {
		_, data, err := c.Conn.Read(c.ctx)
		if err != nil {
			return
		}
		handle(string(data))
	}
}

func newID() string {
	var b [16]byte
	rand.Read(b[:])
	return hex.EncodeToString(b[:])
}
