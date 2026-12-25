package android

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/auth"
	"github.com/DaniilSmirnov/rehub/go/internal/control"
	"github.com/DaniilSmirnov/rehub/go/internal/screen"
	"github.com/coder/websocket"
)

// fakeADB plays an adb server with one device running a scrcpy server.
type fakeADB struct {
	t        *testing.T
	mu       sync.Mutex
	scid     string
	commands []string
	video    []byte
}

var scidArg = regexp.MustCompile(`scid=([0-9a-f]{8})`)

func (f *fakeADB) serve(listener net.Listener) {
	for {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		go f.handle(conn)
	}
}

func readRequest(r io.Reader) string {
	length := make([]byte, 4)
	if _, err := io.ReadFull(r, length); err != nil {
		return ""
	}
	n, _ := strconv.ParseUint(string(length), 16, 32)
	body := make([]byte, n)
	io.ReadFull(r, body)
	return string(body)
}

func (f *fakeADB) handle(conn net.Conn) {
	defer conn.Close()
	if readRequest(conn) != "host:transport:serial" {
		return
	}
	conn.Write([]byte("OKAY"))
	req := readRequest(conn)
	f.mu.Lock()
	f.commands = append(f.commands, req)
	f.mu.Unlock()
	switch {
	case strings.HasPrefix(req, "shell:CLASSPATH="):
		m := scidArg.FindStringSubmatch(req)
		f.mu.Lock()
		f.scid = m[1]
		f.mu.Unlock()
		conn.Write([]byte("OKAY[server] INFO: Device: fake\n"))
		io.Copy(io.Discard, conn)
	case strings.HasPrefix(req, "localabstract:scrcpy_"):
		f.mu.Lock()
		ok := f.scid != "" && req == "localabstract:scrcpy_"+f.scid
		f.mu.Unlock()
		if !ok {
			fmt.Fprintf(conn, "FAIL%04xclosed", 6)
			return
		}
		conn.Write([]byte("OKAY"))
		conn.Write(f.video)
		io.Copy(io.Discard, conn)
	default:
		fmt.Fprintf(conn, "FAIL%04xclosed", 6)
	}
}

func TestStreamScrcpyEndToEnd(t *testing.T) {
	var video bytes.Buffer
	binary.Write(&video, binary.BigEndian, uint32(CodecH264))
	video.Write(sessionPacket(540, 960))
	video.Write(scrcpyPacket(configFlag, []byte("config")))
	video.Write(scrcpyPacket(keyFrameFlag, []byte("key")))

	fake := &fakeADB{t: t, video: video.Bytes()}
	adbListener, _ := net.Listen("tcp", "127.0.0.1:0")
	defer adbListener.Close()
	go fake.serve(adbListener)

	var logs bytes.Buffer
	link := control.New(io.Discard, &syncWriter{w: &logs})
	leases := &screen.Leases{}
	usage := "manual"
	leases.Set(&screen.Lease{Email: "owner@example.com", Usage: &usage}, screen.Join)

	cfg := Config{
		Serial: "serial", Secret: "secret",
		RealWidth: 1080, RealHeight: 1920, Quality: 80,
		ScrcpyJar: "/data/local/tmp/scrcpy.jar", ScrcpyVersion: "5.0.1", ScrcpyBitRate: 8_000_000,
		MinicapApk: "minicap",
	}
	stream := NewStream(cfg, &adb.Client{Addr: adbListener.Addr().String(), Serial: "serial"}, link, leases)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go stream.Run(ctx)
	server := &screen.Server{Log: link, Handle: stream.Handle}
	listener, err := server.Listen(0)
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()

	exp := time.Now().Add(time.Minute)
	token, _ := auth.Sign(map[string]string{"email": "owner@example.com"}, "secret", &exp)
	url := "ws://" + listener.Addr().String() + "/"
	conn, _, err := websocket.Dial(ctx, url, &websocket.DialOptions{Subprotocols: []string{"access_token." + token}})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()

	expectText(t, conn, `{"type":"auth_success","message":"Authentication successful"}`)
	conn.Write(ctx, websocket.MessageText, []byte("size 540x960"))
	conn.Write(ctx, websocket.MessageText, []byte("on"))

	_, data := read(t, conn)
	if !strings.HasPrefix(string(data), "start ") {
		t.Fatalf("expected banner, got %q", data)
	}
	var banner Banner
	json.Unmarshal(data[len("start "):], &banner)
	if banner.Codec != "h264" || banner.RealWidth != 1080 {
		t.Fatalf("banner %+v", banner)
	}
	var got []string
	for len(got) < 3 {
		kind, data := read(t, conn)
		if kind != websocket.MessageBinary {
			t.Fatalf("unexpected text %q", data)
		}
		got = append(got, string(data[12:]))
	}
	if strings.Join(got, ",") != ",config,key" {
		t.Fatalf("got %q", got)
	}
	fake.mu.Lock()
	command := fake.commands[0]
	fake.mu.Unlock()
	for _, want := range []string{"max_size=960", "video_bit_rate=8000000", "max_fps=60", "audio=false", "5.0.1 scid="} {
		if !strings.Contains(command, want) {
			t.Errorf("scrcpy command %q lacks %q", command, want)
		}
	}

	// A watch token of another device is refused
	other := "other-serial"
	watchToken, _ := auth.Sign(map[string]any{"email": "w@example.com", "watch": other}, "secret", &exp)
	watcher, _, err := websocket.Dial(ctx, url, &websocket.DialOptions{Subprotocols: []string{"access_token." + watchToken}})
	if err != nil {
		t.Fatal(err)
	}
	defer watcher.CloseNow()
	expectText(t, watcher, `{"type":"auth_error","message":"Device used by another user"}`)
	if _, _, err := watcher.Read(ctx); websocket.CloseStatus(err) != screen.PolicyViolation {
		t.Fatalf("expected policy violation, got %v", err)
	}
}

func TestStreamRejectsMissingToken(t *testing.T) {
	link := control.New(io.Discard, io.Discard)
	stream := NewStream(Config{Serial: "serial", Secret: "secret", MinicapApk: "minicap"}, &adb.Client{Addr: "127.0.0.1:1", Serial: "serial"}, link, &screen.Leases{})
	server := &screen.Server{Log: link, Handle: stream.Handle}
	listener, err := server.Listen(0)
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	ctx := context.Background()
	conn, _, err := websocket.Dial(ctx, "ws://"+listener.Addr().String()+"/", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	expectText(t, conn, `{"type":"auth_error","message":"Authentication token required"}`)
	_, _, err = conn.Read(ctx)
	if websocket.CloseStatus(err) != screen.PolicyViolation {
		t.Fatalf("expected policy violation, got %v", err)
	}
}

func read(t *testing.T, conn *websocket.Conn) (websocket.MessageType, []byte) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	kind, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	return kind, data
}

func expectText(t *testing.T, conn *websocket.Conn, want string) {
	t.Helper()
	kind, data := read(t, conn)
	if kind != websocket.MessageText || string(data) != want {
		t.Fatalf("got %q, want %q", data, want)
	}
}

type syncWriter struct {
	mu sync.Mutex
	w  io.Writer
}

func (s *syncWriter) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.w.Write(p)
}
