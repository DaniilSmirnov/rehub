package vnc

import (
	"bytes"
	"context"
	"encoding/binary"
	"image/jpeg"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/auth"
	"github.com/DaniilSmirnov/rehub/go/internal/control"
	"github.com/DaniilSmirnov/rehub/go/internal/screen"
	"github.com/coder/websocket"
)

// fakeRFB is an RFB 3.8 server with VNC authentication and a 4x2 red screen.
func fakeRFB(t *testing.T, password string, events chan<- []byte) net.Listener {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		conn.Write([]byte("RFB 003.008\n"))
		version := make([]byte, 12)
		io.ReadFull(conn, version)
		conn.Write([]byte{1, securityVNCAuth})
		chosen := make([]byte, 1)
		io.ReadFull(conn, chosen)
		challenge := []byte("0123456789abcdef")
		conn.Write(challenge)
		response := make([]byte, 16)
		io.ReadFull(conn, response)
		want, _ := vncAuthResponse(password, challenge)
		if !bytes.Equal(response, want) {
			conn.Write([]byte{0, 0, 0, 1})
			binary.Write(conn, binary.BigEndian, uint32(6))
			conn.Write([]byte("denied"))
			return
		}
		conn.Write([]byte{0, 0, 0, 0})
		shared := make([]byte, 1)
		io.ReadFull(conn, shared)
		init := []byte{0, 4, 0, 2}
		init = append(init, make([]byte, 16)...)
		init = binary.BigEndian.AppendUint32(init, 4)
		conn.Write(append(init, "fake"...))
		// SetPixelFormat (20) + SetEncodings (4 + 3*4) + FramebufferUpdateRequest (10)
		setup := make([]byte, 20+16+10)
		io.ReadFull(conn, setup)
		update := []byte{0, 0, 0, 1, 0, 0, 0, 0, 0, 4, 0, 2, 0, 0, 0, 0}
		for i := 0; i < 8; i++ {
			update = append(update, 0, 0, 255, 0) // B G R X: red
		}
		conn.Write(update)
		buf := make([]byte, 64)
		for {
			n, err := conn.Read(buf)
			if err != nil {
				return
			}
			select {
			case events <- append([]byte(nil), buf[:n]...):
			default:
			}
		}
	}()
	return listener
}

func TestStreamEndToEnd(t *testing.T) {
	events := make(chan []byte, 16)
	device := fakeRFB(t, "secret12", events)
	defer device.Close()
	host, port, _ := net.SplitHostPort(device.Addr().String())
	portNumber, _ := strconv.Atoi(port)

	var out lockedBuffer
	link := control.New(&out, io.Discard)
	leases := &screen.Leases{}
	leases.Set(&screen.Lease{Email: "owner@example.com"}, screen.Join)
	stream := NewStream(Config{
		Serial: "vnc", Secret: "s",
		Session: SessionConfig{Host: host, Port: portNumber, Password: "secret12", Quality: 80, MaxFPS: 50},
	}, link, leases)
	server := &screen.Server{Log: link, Handle: stream.Handle}
	listener, err := server.Listen(0)
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()

	exp := time.Now().Add(time.Minute)
	token, _ := auth.Sign(map[string]string{"email": "owner@example.com"}, "s", &exp)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws://"+listener.Addr().String()+"/", &websocket.DialOptions{Subprotocols: []string{"access_token." + token}})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	kind, data, err := conn.Read(ctx)
	if err != nil || kind != websocket.MessageText || string(data) != screen.AuthMessage(true, "Authentication successful") {
		t.Fatalf("got %q, %v", data, err)
	}
	kind, data, err = conn.Read(ctx)
	if err != nil || kind != websocket.MessageBinary {
		t.Fatalf("expected a frame, got %v %q", err, data)
	}
	img, err := jpeg.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	if r, g, b, _ := img.At(1, 1).RGBA(); r>>8 < 200 || g>>8 > 60 || b>>8 > 60 {
		t.Fatalf("expected red, got %d %d %d", r>>8, g>>8, b>>8)
	}
	if !strings.Contains(out.String(), `{"height":2,"type":"size","width":4}`) {
		t.Fatalf("no size event in %q", out.String())
	}

	// Input from the worker reaches the device
	stream.Session().Pointer(1, 1, 1)
	deadline := time.After(2 * time.Second)
	for {
		select {
		case event := <-events:
			if i := bytes.IndexByte(event, 5); i >= 0 && len(event) >= i+6 &&
				bytes.Equal(event[i:i+6], []byte{5, 1, 0, 3, 0, 1}) {
				return
			}
		case <-deadline:
			t.Fatal("no pointer event")
		}
	}
}

func TestStreamRejectsOtherUser(t *testing.T) {
	link := control.New(io.Discard, io.Discard)
	leases := &screen.Leases{}
	leases.Set(&screen.Lease{Email: "owner@example.com"}, screen.Join)
	stream := NewStream(Config{Serial: "vnc", Secret: "s", Session: SessionConfig{Host: "127.0.0.1", Port: 1}}, link, leases)
	server := &screen.Server{Log: link, Handle: stream.Handle}
	listener, _ := server.Listen(0)
	defer server.Close()
	exp := time.Now().Add(time.Minute)
	token, _ := auth.Sign(map[string]string{"email": "other@example.com"}, "s", &exp)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws://"+listener.Addr().String()+"/", &websocket.DialOptions{Subprotocols: []string{"access_token." + token}})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	_, data, _ := conn.Read(ctx)
	if string(data) != screen.AuthMessage(false, "Authentication failed") {
		t.Fatalf("got %q", data)
	}
	if _, _, err := conn.Read(ctx); websocket.CloseStatus(err) != screen.PolicyViolation {
		t.Fatalf("expected policy violation, got %v", err)
	}
}

func TestFramebufferCopyRect(t *testing.T) {
	fb, _ := NewFramebuffer(4, 1)
	fb.Apply(Rect{X: 0, Y: 0, Width: 2, Height: 1, Encoding: encodingRaw, Data: []byte{1, 2, 3, 0, 4, 5, 6, 0}})
	if err := fb.Apply(Rect{X: 2, Y: 0, Width: 2, Height: 1, Encoding: encodingCopyRect, SrcX: 0, SrcY: 0}); err != nil {
		t.Fatal(err)
	}
	want := []byte{3, 2, 1, 255, 6, 5, 4, 255, 3, 2, 1, 255, 6, 5, 4, 255}
	if !bytes.Equal(fb.img.Pix, want) {
		t.Fatalf("got %v", fb.img.Pix)
	}
	if err := fb.Apply(Rect{X: 3, Y: 0, Width: 2, Height: 1, Encoding: encodingCopyRect}); err == nil {
		t.Fatal("rectangle outside the framebuffer accepted")
	}
}

// lockedBuffer can be read while the link writes to it
type lockedBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *lockedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}
