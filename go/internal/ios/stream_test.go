package ios

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/auth"
	"github.com/DaniilSmirnov/rehub/go/internal/control"
	"github.com/DaniilSmirnov/rehub/go/internal/screen"
	"github.com/coder/websocket"
)

var jpegA = []byte{0xff, 0xd8, 'a', 0xff, 0x00, 0xff, 0xd9}
var jpegB = []byte{0xff, 0xd8, 'b', 0xff, 0xd9}

func TestReadMJPEG(t *testing.T) {
	withLength := fmt.Sprintf("--BoundaryString\r\nContent-type: image/jpeg\r\nContent-Length: %d\r\n\r\n%s\r\n--BoundaryString\r\nContent-Length: %d\r\n\r\n%s\r\n", len(jpegA), jpegA, len(jpegB), jpegB)
	without := fmt.Sprintf("--b\r\nContent-Type: image/jpeg\r\n\r\n%s\r\n--b\r\n\r\n%s", jpegA, jpegB)
	for name, body := range map[string]string{"with length": withLength, "without length": without} {
		var frames [][]byte
		err := ReadMJPEG(strings.NewReader(body), func(frame []byte) { frames = append(frames, frame) })
		if err != io.EOF {
			t.Fatalf("%s: %v", name, err)
		}
		if len(frames) != 2 || !bytes.Equal(frames[0], jpegA) || !bytes.Equal(frames[1], jpegB) {
			t.Fatalf("%s: got %q", name, frames)
		}
	}
}

func TestStreamSharesOneUpstream(t *testing.T) {
	requests := make(chan struct{}, 8)
	wda := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests <- struct{}{}
		w.Header().Set("Content-Type", "multipart/x-mixed-replace; boundary=--BoundaryString")
		for {
			_, err := fmt.Fprintf(w, "--BoundaryString\r\nContent-Length: %d\r\n\r\n%s\r\n", len(jpegA), jpegA)
			if err != nil {
				return
			}
			w.(http.Flusher).Flush()
			select {
			case <-r.Context().Done():
				return
			case <-time.After(20 * time.Millisecond):
			}
		}
	}))
	defer wda.Close()

	var events lockedBuffer
	link := control.New(&events, io.Discard)
	leases := &screen.Leases{}
	leases.Set(&screen.Lease{Email: "owner@example.com"}, screen.Join)
	stream := NewStream(Config{Serial: "ios", Secret: "s", MJPEGURL: wda.URL}, link, leases)
	server := &screen.Server{Log: link, Handle: stream.Handle}
	listener, _ := server.Listen(0)
	defer server.Close()

	exp := time.Now().Add(time.Minute)
	token, _ := auth.Sign(map[string]string{"email": "owner@example.com"}, "s", &exp)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	dial := func() *websocket.Conn {
		conn, _, err := websocket.Dial(ctx, "ws://"+listener.Addr().String()+"/", &websocket.DialOptions{Subprotocols: []string{"access_token." + token}})
		if err != nil {
			t.Fatal(err)
		}
		if _, data, err := conn.Read(ctx); err != nil || string(data) != screen.AuthMessage(true, "Authentication successful") {
			t.Fatalf("got %q, %v", data, err)
		}
		return conn
	}
	first, second := dial(), dial()
	for _, conn := range []*websocket.Conn{first, second} {
		kind, data, err := conn.Read(ctx)
		if err != nil || kind != websocket.MessageBinary || !bytes.Equal(data, jpegA) {
			t.Fatalf("got %v %q", err, data)
		}
	}
	if len(requests) != 1 {
		t.Fatalf("%d MJPEG connections for two viewers", len(requests))
	}
	first.Close(websocket.StatusNormalClosure, "")
	second.Close(websocket.StatusNormalClosure, "")
	time.Sleep(100 * time.Millisecond)
	got := events.String()
	if strings.Count(got, `"state":"start"`) != 2 || strings.Count(got, `"state":"end"`) != 2 {
		t.Fatalf("viewer events %q", got)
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
