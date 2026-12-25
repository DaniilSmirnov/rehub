package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"

	"github.com/DaniilSmirnov/rehub/go/internal/auth"
	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/ios/goios"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
)

// fakeWDA answers like WebDriverAgent and records what it was asked.
type fakeWDA struct {
	mu       sync.Mutex
	requests []string
}

func (f *fakeWDA) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.requests = append(f.requests, r.Method+" "+r.URL.Path)
	f.mu.Unlock()
	var reply any = map[string]any{"value": nil}
	switch {
	case r.URL.Path == "/status":
		reply = map[string]any{"value": map[string]any{"state": "success", "device": "iphone", "ready": true}}
	case r.Method == http.MethodPost && r.URL.Path == "/session":
		reply = map[string]any{"sessionId": "S", "value": map[string]any{}}
	case r.URL.Path == "/session/S" && r.Method == http.MethodGet:
		reply = map[string]any{"sessionId": "S", "value": map[string]any{"capabilities": map[string]any{"sdkVersion": "17.2", "device": "iphone"}}}
	case strings.HasSuffix(r.URL.Path, "/orientation"):
		reply = map[string]any{"value": "PORTRAIT"}
	case strings.HasSuffix(r.URL.Path, "/wda/screen"):
		reply = map[string]any{"value": map[string]any{"screenSize": map[string]any{"width": 390, "height": 844}, "scale": 3}}
	case strings.HasSuffix(r.URL.Path, "/wda/batteryInfo"):
		reply = map[string]any{"value": map[string]any{"state": 2, "level": 0.8}}
	}
	json.NewEncoder(w).Encode(reply)
}

func (f *fakeWDA) asked(request string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, r := range f.requests {
		if r == request {
			return true
		}
	}
	return false
}

func listenPort(t *testing.T, h http.Handler) int {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := &http.Server{Handler: h}
	go server.Serve(l)
	t.Cleanup(func() { server.Close() })
	return l.Addr().(*net.TCPAddr).Port
}

func TestIOSAgent(t *testing.T) {
	const udid = "00008030-001A"
	fake := &fakeWDA{}
	wdaPort := listenPort(t, fake)
	mjpegPort := listenPort(t, http.NotFoundHandler())
	models := filepath.Join(t.TempDir(), "devices.json")
	os.WriteFile(models, []byte(`[{"device_id":"iPhone14,2","full_family":"iPhone 13 Pro"}]`), 0o644)

	h := &hub{in: make(chan [][]byte, 16)}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	var busy []string
	var mu sync.Mutex
	cfg := Config{
		Provider: "p", Log: log, GroupTimeout: time.Minute, HeartbeatInterval: time.Hour,
		Dial: func(string, *slog.Logger) (*device.Transport, error) { return device.NewTransport(h, h.in, log), nil },
		OnBusy: func(_ string, b bool, email, _ string) {
			mu.Lock()
			busy = append(busy, fmt.Sprintf("%v %s", b, email))
			mu.Unlock()
		},
	}
	connectPort := freePort(t)
	icfg := IOSConfig{
		Secret: "s", URLPattern: "ws://${publicIp}:${publicPort}", ConnectURLPattern: "http://${publicIp}:${publicPort}", PublicIP: "dev",
		ModelsFile: models, WDASettle: time.Millisecond, WDATimeout: 5 * time.Second,
		Launch: func(context.Context, string, int, int, bool, *slog.Logger) (<-chan error, error) {
			return make(chan error), nil
		},
		Describe: func(context.Context, string) (goios.Description, error) {
			return goios.Description{Name: "Dan's iPhone", OSVersion: "iOS 17.2", Architecture: "arm64e", ProductType: "iPhone14,2"}, nil
		},
	}
	ctx, cancel := context.WithCancel(context.Background())
	finished := make(chan error, 1)
	screenPort := freePort(t)
	go func() { finished <- RunIOS(ctx, cfg, icfg, udid, []int{screenPort, connectPort, wdaPort, mjpegPort}) }()

	h.await(t, func(s sent) bool { _, ok := s.message.(*pb.DeviceIosIntroductionMessage); return ok })
	h.command(t, "", &pb.DeviceRegisteredMessage{Serial: proto.String(udid)})
	state := h.await(t, func(s sent) bool { _, ok := s.message.(*pb.InitializeIosDeviceState); return ok }).message.(*pb.InitializeIosDeviceState)
	if o := state.GetOptions(); o.GetMarketName() != "iPhone 13 Pro" || o.GetName() != "Dan's iPhone" || o.GetSdk() != "17.2" || o.GetPlatform() != "iOS" {
		t.Fatal(o)
	}
	size := h.await(t, func(s sent) bool { _, ok := s.message.(*pb.SizeIosDevice); return ok }).message.(*pb.SizeIosDevice)
	if size.GetWidth() != 390 || size.GetScale() != 3 || size.GetUrl() != "ws://dev:"+strconv.Itoa(screenPort) {
		t.Fatal(size)
	}
	h.await(t, func(s sent) bool { _, ok := s.message.(*pb.DeviceReadyMessage); return ok })
	h.await(t, func(s sent) bool {
		m, ok := s.message.(*pb.DeviceStatusMessage)
		return ok && m.GetStatus() == pb.DeviceStatus_ONLINE
	})

	h.command(t, "g1", &pb.GroupMessage{Owner: &pb.OwnerMessage{Email: proto.String("a@b.c"), Name: proto.String("A"), Group: proto.String("grp")}})
	h.await(t, done("g1", true))
	h.command(t, "t", &pb.TouchDownMessage{Seq: proto.Uint32(1), Contact: proto.Uint32(0), X: proto.Float32(0.5), Y: proto.Float32(0.5), Pressure: proto.Float32(1)})
	h.command(t, "t", &pb.TouchUpMessage{Seq: proto.Uint32(2), Contact: proto.Uint32(0)})
	waitTrue(t, func() bool { return fake.asked("POST /session/S/wda/touchAndHold") })

	h.command(t, "c1", &pb.ConnectStartMessage{})
	reply := h.await(t, done("c1", true)).message.(*pb.TransactionDoneMessage)
	if reply.GetData() != "http://dev:"+strconv.Itoa(connectPort) {
		t.Fatal(reply.GetData())
	}
	base := "http://127.0.0.1:" + strconv.Itoa(connectPort)
	if resp, err := http.Get(base + "/status"); err != nil || resp.StatusCode != http.StatusForbidden {
		t.Fatal("no token let through", err)
	}
	token, _ := auth.Sign(map[string]any{"email": "a@b.c"}, "s", nil)
	req, _ := http.NewRequest(http.MethodGet, base+"/source", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK || !fake.asked("GET /source") {
		t.Fatal("owner not let through", err)
	}

	h.command(t, "fs", &pb.FileSystemListMessage{Dir: proto.String("/")})
	h.await(t, done("fs", false))
	h.command(t, "u1", &pb.UngroupMessage{})
	h.await(t, done("u1", true))
	waitTrue(t, func() bool { return fake.asked("POST /session/S/wda/lock") })
	h.await(t, func(s sent) bool { _, ok := s.message.(*pb.ConnectStoppedMessage); return ok })
	cancel()
	if err := <-finished; err != nil {
		t.Fatal(err)
	}
	h.await(t, func(s sent) bool { _, ok := s.message.(*pb.DeviceAbsentMessage); return ok })
	mu.Lock()
	defer mu.Unlock()
	if strings.Join(busy, ",") != "true a@b.c,false ,false " {
		t.Fatal(busy)
	}
}

func waitTrue(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatal("condition not met")
		}
		time.Sleep(5 * time.Millisecond)
	}
}
