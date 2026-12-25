package agent

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"log/slog"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/adb/adbtest"
	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/stfservice"
	spb "github.com/DaniilSmirnov/rehub/go/internal/stfservice/pb"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/anypb"
)

var partial = proto.UnmarshalOptions{AllowPartial: true}

type sent struct {
	channel string
	message proto.Message
}

// hub plays the processor: commands go in, what the device sends is kept.
type hub struct {
	mu   sync.Mutex
	sent []sent
	in   chan [][]byte
}

func (h *hub) Send(frames [][]byte) bool {
	var envelope pb.Envelope
	partial.Unmarshal(frames[len(frames)-1], &envelope)
	message, _ := envelope.GetMessage().UnmarshalNew()
	// Replies carry their transaction's channel; events none
	channel := envelope.GetChannel()
	h.mu.Lock()
	h.sent = append(h.sent, sent{channel, message})
	h.mu.Unlock()
	return true
}

func (h *hub) Close() {}

func (h *hub) command(t *testing.T, channel string, message proto.Message) {
	t.Helper()
	a, _ := anypb.New(message)
	envelope, _ := proto.MarshalOptions{AllowPartial: true}.Marshal(&pb.Envelope{Message: a, Channel: proto.String(channel)})
	h.in <- [][]byte{[]byte("D"), []byte("p"), []byte("s"), []byte("processor"), envelope}
}

// await waits for a sent message that match accepts.
func (h *hub) await(t *testing.T, match func(sent) bool) sent {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		h.mu.Lock()
		for _, s := range h.sent {
			if match(s) {
				h.mu.Unlock()
				return s
			}
		}
		h.mu.Unlock()
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("expected message not sent")
	return sent{}
}

func done(channel string, success bool) func(sent) bool {
	return func(s sent) bool {
		d, ok := s.message.(*pb.TransactionDoneMessage)
		return ok && s.channel == channel && d.GetSuccess() == success
	}
}

// fakeService plays STFService's agent and service sockets.
type fakeService struct {
	mu   sync.Mutex
	keys []int32
	reqs []spb.MessageType
}

func (f *fakeService) local(address string, conn net.Conn) bool {
	switch address {
	case "localabstract:stfagent":
		go func() {
			r := bufio.NewReader(conn)
			for {
				data, err := stfservice.ReadDelimited(r)
				if err != nil {
					return
				}
				var e spb.Envelope
				partial.Unmarshal(data, &e)
				var k spb.KeyEventRequest
				partial.Unmarshal(e.GetMessage(), &k)
				f.mu.Lock()
				f.keys = append(f.keys, k.GetKeyCode())
				f.mu.Unlock()
			}
		}()
	case "localabstract:stfservice":
		go func() {
			r := bufio.NewReader(conn)
			for {
				data, err := stfservice.ReadDelimited(r)
				if err != nil {
					return
				}
				var e spb.Envelope
				partial.Unmarshal(data, &e)
				f.mu.Lock()
				f.reqs = append(f.reqs, e.GetType())
				f.mu.Unlock()
				var answer proto.Message = &spb.SetWakeLockResponse{Success: proto.Bool(true)}
				switch e.GetType() {
				case spb.MessageType_GET_WIFI_STATUS:
					answer = &spb.GetWifiStatusResponse{Success: proto.Bool(true), Status: proto.Bool(true)}
				case spb.MessageType_GET_PROPERTIES:
					answer = &spb.GetPropertiesResponse{Success: proto.Bool(true), Properties: []*spb.Property{
						{Name: proto.String("imei"), Value: proto.String("35000")}}}
				case spb.MessageType_GET_BROWSERS:
					answer = &spb.GetBrowsersResponse{Success: proto.Bool(true), Selected: proto.Bool(true), Apps: []*spb.BrowserApp{
						{Name: proto.String("Chrome"), Component: proto.String("com.android.chrome/x"), Selected: proto.Bool(true), System: proto.Bool(true)}}}
				case spb.MessageType_GET_SERVICES:
					answer = &spb.GetServicesAvailabilityResponse{Success: proto.Bool(true), HasGMS: proto.Bool(true), HasHMS: proto.Bool(false)}
				case spb.MessageType_GET_RINGER_MODE:
					answer = &spb.GetRingerModeResponse{Success: proto.Bool(true), Mode: spb.RingerMode_VIBRATE.Enum()}
				}
				body, _ := proto.MarshalOptions{AllowPartial: true}.Marshal(answer)
				reply, _ := proto.MarshalOptions{AllowPartial: true}.Marshal(&spb.Envelope{Id: e.Id, Type: e.Type, Message: body})
				stfservice.WriteDelimited(conn, reply)
			}
		}()
	default:
		return false
	}
	return true
}

func (f *fakeService) requested(t spb.MessageType) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, r := range f.reqs {
		if r == t {
			return true
		}
	}
	return false
}

func logcatEntry(priority byte, tag, message string) []byte {
	payload := append([]byte{priority}, append([]byte(tag+"\x00"), []byte(message+"\x00")...)...)
	header := make([]byte, 20)
	binary.LittleEndian.PutUint16(header, uint16(len(payload)))
	binary.LittleEndian.PutUint32(header[4:], 42)
	binary.LittleEndian.PutUint32(header[12:], 1700000000)
	return append(header, payload...)
}

func TestAndroidPlugin(t *testing.T) {
	server, err := adbtest.Start("s1")
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	app := &fakeService{}
	server.Local = app.local
	var cmu sync.Mutex
	var commands []string
	server.Shell = func(c string) (string, bool) {
		cmu.Lock()
		commands = append(commands, c)
		cmu.Unlock()
		switch {
		case c == "pm path jp.co.cyberagent.stf":
			return "package:/data/app/stf.apk\n", true
		case strings.Contains(c, "--version"):
			return "3.0.0", true
		case c == "echo hello":
			return "hello\n", true
		case c == "pm list packages 2>/dev/null":
			return "package:com.android.chrome\n", true
		case strings.HasPrefix(c, "echo && logcat"):
			// A shell that turns \n into \r\n, like old devices
			var b bytes.Buffer
			b.WriteString("\r\n")
			b.Write(bytes.ReplaceAll(logcatEntry(6, "App", "line\nbreak"), []byte("\n"), []byte("\r\n")))
			b.Write(logcatEntry(2, "Noise", "verbose"))
			return b.String(), true
		}
		return "", true
	}
	server.KeepOpen = func(c string) bool {
		return (strings.Contains(c, "exec app_process") && !strings.Contains(c, "--version")) || strings.HasPrefix(c, "echo && logcat")
	}
	server.Put("/sdcard/notes.txt", []byte("hi"), 0o644)

	h := &hub{in: make(chan [][]byte, 16)}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	transport := device.NewTransport(h, h.in, log)
	d := &Device{
		Serial: "s1", Ports: []int{7400, 7401}, ADB: &adb.Client{Addr: server.Addr, Serial: "s1"},
		Props:    map[string]string{"ro.build.version.sdk": "34"},
		Identity: &pb.DeviceIdentityMessage{Serial: proto.String("s1"), Model: proto.String("Pixel 7"), Version: proto.String("14.0.0"), Display: &pb.DeviceDisplayMessage{Width: proto.Int32(1080)}},
		Log:      log,
	}
	a := &Android{MuteMaster: "inuse", Cleanup: Cleanup{Enabled: true}}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := a.Prepare(ctx, d); err != nil {
		t.Fatal(err)
	}
	if d.Identity.GetPhone().GetImei() != "35000" {
		t.Fatal("phone properties not in the identity", d.Identity.GetPhone())
	}
	d.Transport, d.Group = transport, device.NewGroup("s1", time.Minute, transport, log)
	go a.Run(ctx, d)

	h.await(t, func(s sent) bool {
		m, ok := s.message.(*pb.DeviceBrowserMessage)
		return ok && len(m.GetApps()) == 1 && m.GetApps()[0].GetType() == "chrome"
	})
	h.await(t, func(s sent) bool {
		m, ok := s.message.(*pb.GetServicesAvailabilityMessage)
		return ok && m.GetHasGMS()
	})

	h.command(t, "c-shell", &pb.ShellCommandMessage{Command: proto.String("echo hello"), Timeout: proto.Uint32(5000)})
	h.await(t, func(s sent) bool {
		p, ok := s.message.(*pb.TransactionProgressMessage)
		return ok && s.channel == "c-shell" && p.GetData() == "hello\n"
	})
	h.await(t, done("c-shell", true))

	h.command(t, "c-wifi", &pb.WifiGetStatusMessage{})
	reply := h.await(t, done("c-wifi", true)).message.(*pb.TransactionDoneMessage)
	if reply.GetData() != "wifi_enabled" {
		t.Fatal(reply.GetData())
	}

	h.command(t, "c-ringer", &pb.RingerGetMessage{})
	ringer := h.await(t, done("c-ringer", true)).message.(*pb.TransactionDoneMessage)
	if ringer.GetBody() != `"VIBRATE"` {
		t.Fatal(ringer.GetBody())
	}

	h.command(t, "c-key", &pb.KeyPressMessage{Key: proto.String("home")})
	deadline := time.Now().Add(3 * time.Second)
	for {
		app.mu.Lock()
		n := len(app.keys)
		app.mu.Unlock()
		if n > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("key press not sent to the agent")
		}
		time.Sleep(5 * time.Millisecond)
	}

	// A booking whose requirements the device does not meet is refused
	h.command(t, "c-group-bad", &pb.GroupMessage{
		Owner:        &pb.OwnerMessage{Email: proto.String("a@b.c"), Name: proto.String("A"), Group: proto.String("g-a")},
		Timeout:      proto.Uint32(60000),
		Requirements: []*pb.DeviceRequirement{{Name: proto.String("version"), Value: proto.String(">=15"), Type: pb.RequirementType_SEMVER.Enum()}},
		Keys:         []string{},
	})
	h.await(t, done("c-group-bad", false))

	// Logcat needs an owner
	h.command(t, "c-logcat-early", &pb.LogcatStartMessage{})
	h.await(t, done("c-logcat-early", false))

	h.command(t, "c-group", &pb.GroupMessage{
		Owner:        &pb.OwnerMessage{Email: proto.String("a@b.c"), Name: proto.String("A"), Group: proto.String("g-a")},
		Timeout:      proto.Uint32(60000),
		Requirements: []*pb.DeviceRequirement{{Name: proto.String("version"), Value: proto.String(">=14"), Type: pb.RequirementType_SEMVER.Enum()}},
		Keys:         []string{},
	})
	h.await(t, done("c-group", true))
	deadline = time.Now().Add(3 * time.Second)
	for !app.requested(spb.MessageType_SET_WAKE_LOCK) || !app.requested(spb.MessageType_SET_MASTER_MUTE) {
		if time.Now().After(deadline) {
			t.Fatal("joining did not take the wake lock and mute")
		}
		time.Sleep(5 * time.Millisecond)
	}

	h.command(t, "c-logcat", &pb.LogcatStartMessage{Filters: []*pb.LogcatFilter{{Tag: proto.String("*"), Priority: proto.Uint32(4)}}})
	h.await(t, done("c-logcat", true))
	entry := h.await(t, func(s sent) bool { _, ok := s.message.(*pb.DeviceLogcatEntryMessage); return ok })
	if e := entry.message.(*pb.DeviceLogcatEntryMessage); e.GetTag() != "App" ||
		e.GetMessage() != "line\nbreak" || e.GetPid() != 42 || e.GetDate() != 1700000000 {
		t.Fatalf("logcat entry %s %v", entry.channel, e)
	}

	h.command(t, "c-env", &pb.DeviceEnvironmentMessage{Timezone: proto.String("Europe/Moscow")})
	h.await(t, done("c-env", true))
	h.command(t, "c-env-bad", &pb.DeviceEnvironmentMessage{Timezone: proto.String("Europe/Moscow; reboot")})
	h.await(t, done("c-env-bad", false))

	h.command(t, "c-ls", &pb.FileSystemListMessage{Dir: proto.String("/sdcard")})
	ls := h.await(t, done("c-ls", true)).message.(*pb.TransactionDoneMessage)
	var files []map[string]any
	json.Unmarshal([]byte(ls.GetBody()), &files)
	if len(files) != 1 || files[0]["name"] != "notes.txt" {
		t.Fatal(ls.GetBody())
	}

	h.command(t, "c-ungroup", &pb.UngroupMessage{Requirements: []*pb.DeviceRequirement{}})
	h.await(t, done("c-ungroup", true))
	// Leaving restores the time zone and sleeps the screen
	deadline = time.Now().Add(3 * time.Second)
	for {
		cmu.Lock()
		all := strings.Join(commands, "\n")
		cmu.Unlock()
		if strings.Contains(all, "cmd alarm set-timezone Europe/Moscow") &&
			strings.Contains(all, "settings put global auto_time_zone 1") &&
			strings.Contains(all, "input keyevent 223") {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("commands:\n%s", all)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestMatchRequirements(t *testing.T) {
	id := &pb.DeviceIdentityMessage{Model: proto.String("Pixel 7"), Version: proto.String("14"), Manufacturer: proto.String("GOOGLE")}
	ok := []*pb.DeviceRequirement{
		{Name: proto.String("model"), Value: proto.String("Pixel*"), Type: pb.RequirementType_GLOB.Enum()},
		{Name: proto.String("manufacturer"), Value: proto.String("GOOGLE"), Type: pb.RequirementType_EXACT.Enum()},
		{Name: proto.String("version"), Value: proto.String("^14"), Type: pb.RequirementType_SEMVER.Enum()},
	}
	if err := MatchRequirements(id, ok); err != nil {
		t.Fatal(err)
	}
	bad := []*pb.DeviceRequirement{{Name: proto.String("abi"), Value: proto.String("x86"), Type: pb.RequirementType_EXACT.Enum()}}
	if err := MatchRequirements(id, bad); err == nil {
		t.Fatal("missing capability matched")
	}
}

func TestCleanupChecks(t *testing.T) {
	if _, err := CheckCleanupFolders([]string{"/system/app"}); err == nil {
		t.Fatal("system folder accepted")
	}
	if _, err := CheckCleanupFolders([]string{"/"}); err == nil {
		t.Fatal("root accepted")
	}
	if got, err := CheckCleanupFolders([]string{"/sdcard/Download/"}); err != nil || got[0] != "/sdcard/Download" {
		t.Fatal(got, err)
	}
	if _, err := CheckClearPackages([]string{"com.android.shell"}); err == nil {
		t.Fatal("system package accepted")
	}
}
