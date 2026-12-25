package stfservice

import (
	"bufio"
	"context"
	"io"
	"log/slog"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/adb/adbtest"
	"github.com/DaniilSmirnov/rehub/go/internal/stfservice/pb"
	"google.golang.org/protobuf/proto"
)

type fakeApp struct {
	mu     sync.Mutex
	keys   []*pb.KeyEventRequest
	agents int
}

func (f *fakeApp) local(address string, conn net.Conn) bool {
	switch address {
	case agentSocket:
		f.mu.Lock()
		f.agents++
		f.mu.Unlock()
		go func() {
			defer conn.Close()
			r := bufio.NewReader(conn)
			for {
				data, err := ReadDelimited(r)
				if err != nil {
					return
				}
				e := &pb.Envelope{}
				unmarshal.Unmarshal(data, e)
				k := &pb.KeyEventRequest{}
				unmarshal.Unmarshal(e.GetMessage(), k)
				f.mu.Lock()
				f.keys = append(f.keys, k)
				f.mu.Unlock()
			}
		}()
	case serviceSocket:
		go func() {
			defer conn.Close()
			battery, _ := marshal.Marshal(&pb.BatteryEvent{Status: proto.String("charging"), Level: proto.Uint32(80)})
			event, _ := marshal.Marshal(&pb.Envelope{Type: pb.MessageType_EVENT_BATTERY.Enum(), Message: battery})
			WriteDelimited(conn, event)
			r := bufio.NewReader(conn)
			for {
				data, err := ReadDelimited(r)
				if err != nil {
					return
				}
				e := &pb.Envelope{}
				unmarshal.Unmarshal(data, e)
				var answer proto.Message
				switch e.GetType() {
				case pb.MessageType_GET_VERSION:
					answer = &pb.GetVersionResponse{Success: proto.Bool(true), Version: proto.String("3.0.0")}
				case pb.MessageType_GET_PROPERTIES:
					answer = &pb.GetPropertiesResponse{Success: proto.Bool(true), Properties: []*pb.Property{{Name: proto.String("network"), Value: proto.String("LTE")}}}
				default:
					answer = &pb.SetWifiEnabledResponse{Success: proto.Bool(false)}
				}
				body, _ := marshal.Marshal(answer)
				reply, _ := marshal.Marshal(&pb.Envelope{Id: e.Id, Type: e.Type, Message: body})
				WriteDelimited(conn, reply)
			}
		}()
	default:
		return false
	}
	return true
}

func TestService(t *testing.T) {
	server, err := adbtest.Start("s1")
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	app := &fakeApp{}
	server.Local = app.local
	server.Shell = func(c string) (string, bool) {
		switch {
		case c == "pm path "+Package:
			return "package:/data/app/stf.apk\n", true
		case strings.Contains(c, "--version"):
			return "3.0.0", true
		case strings.HasPrefix(c, "service call iphonesubinfo"):
			return "imei: 123456789012345\n", true
		}
		return "", true
	}
	server.KeepOpen = func(c string) bool {
		return strings.Contains(c, "exec app_process") && !strings.Contains(c, "--version")
	}

	batteries := make(chan *pb.BatteryEvent, 1)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s, err := Start(ctx, Options{
		ADB: &adb.Client{Addr: server.Addr, Serial: "s1"}, SDK: 34,
		Log:    slog.New(slog.NewTextHandler(io.Discard, nil)),
		Events: Events{Battery: func(e *pb.BatteryEvent) { batteries <- e }},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	select {
	case b := <-batteries:
		if b.GetLevel() != 80 || b.GetStatus() != "charging" {
			t.Fatal(b)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("no battery event")
	}
	if v, err := s.Version(ctx); err != nil || v != "3.0.0" {
		t.Fatal(v, err)
	}
	props, err := s.Properties(ctx, []string{"imei", "network"})
	if err != nil || props["network"] != "LTE" || props["imei"] != "123456789012345" {
		t.Fatal(props, err)
	}
	if err := s.SetWifi(ctx, true); err == nil {
		t.Fatal("refused request reported as success")
	}
	if err := s.NamedKey(pb.KeyEvent_PRESS, "home"); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		app.mu.Lock()
		n := len(app.keys)
		app.mu.Unlock()
		if n == 1 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("key not received")
		}
		time.Sleep(10 * time.Millisecond)
	}
	app.mu.Lock()
	defer app.mu.Unlock()
	if app.keys[0].GetKeyCode() != 3 || app.keys[0].GetEvent() != pb.KeyEvent_PRESS {
		t.Fatal(app.keys[0])
	}
}
