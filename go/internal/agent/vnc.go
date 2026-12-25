package agent

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	"google.golang.org/protobuf/proto"

	"github.com/DaniilSmirnov/rehub/go/internal/control"
	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/screen"
	"github.com/DaniilSmirnov/rehub/go/internal/vnc"
	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
)

// VNCDevice is a device behind a VNC server, connected through the provider
// API (lib/units/vnc-device).
type VNCDevice struct {
	Serial   string
	Host     string
	Port     int
	Password string
	// Shown as the model and market name
	Name string
	// Shown as the platform; VNC by default
	OS string
	// Shown as the product; VNC by default
	Model string
	// Seconds of inactivity before an owned device is released; 0 keeps the provider's
	GroupTimeout time.Duration
}

// VNCConfig is what every VNC device of the provider shares.
type VNCConfig struct {
	Secret         string
	URLPattern     string
	PublicIP       string
	Quality        int
	PingInterval   time.Duration
	MaxFPS         float64
	ConnectTimeout time.Duration
}

// KeySym maps a key name the UI sends to an X11 keysym (vnc-device/plugins/util.ts).
func KeySym(name string) (uint32, bool) {
	aliases := map[string]string{
		"del": "backspace", "forward_del": "delete", "page_up": "pageup", "page_down": "pagedown",
		"move_home": "home", "move_end": "end", "shift_left": "shiftleft", "shift_right": "shiftright",
		"ctrl_left": "controlleft", "ctrl_right": "controlright", "alt_left": "altleft",
		"alt_right": "altright", "meta_left": "superleft", "meta_right": "superright",
		"caps_lock": "capslock", "num_lock": "numlock",
	}
	codes := map[string]uint32{
		"backspace": 0xff08, "tab": 0xff09, "enter": 0xff0d, "escape": 0xff1b, "insert": 0xff63,
		"delete": 0xffff, "home": 0xff50, "end": 0xff57, "pageup": 0xff55, "pagedown": 0xff56,
		"dpad_left": 0xff51, "dpad_up": 0xff52, "dpad_right": 0xff53, "dpad_down": 0xff54,
		"f1": 0xffbe, "f2": 0xffbf, "f3": 0xffc0, "f4": 0xffc1, "f5": 0xffc2, "f6": 0xffc3,
		"f7": 0xffc4, "f8": 0xffc5, "f9": 0xffc6, "f10": 0xffc7, "f11": 0xffc8, "f12": 0xffc9,
		"shiftleft": 0xffe1, "shiftright": 0xffe2, "controlleft": 0xffe3, "controlright": 0xffe4,
		"metaleft": 0xffe7, "metaright": 0xffe8, "altleft": 0xffe9, "altright": 0xffea,
		"capslock": 0xffe5, "numlock": 0xff7f, "menu": 0xff67, "superleft": 0xffeb, "superright": 0xffec,
		"space": 0x20,
	}
	lower := strings.ToLower(name)
	if alias, ok := aliases[lower]; ok {
		lower = alias
	}
	if code, ok := codes[lower]; ok {
		return code, true
	}
	if runes := []rune(name); len(runes) == 1 {
		return CharKeySym(runes[0]), true
	}
	return 0, false
}

// CharKeySym is the keysym that types r.
func CharKeySym(r rune) uint32 {
	switch r {
	case '\n', '\r':
		return 0xff0d
	case '\t':
		return 0xff09
	}
	if r <= 0xff {
		return uint32(r)
	}
	return 0x01000000 | uint32(r)
}

// RunVNC serves one VNC device until ctx ends.
func RunVNC(ctx context.Context, cfg Config, vcfg VNCConfig, v VNCDevice, ports []int) error {
	log := cfg.Log.With("serial", v.Serial)
	log.Info("preparing VNC device", "at", fmt.Sprintf("%s:%d", v.Host, v.Port))
	transport, err := device.Dial(cfg.Provider, v.Serial, cfg.Endpoints, cfg.Keys, log)
	if err != nil {
		return fmt.Errorf("unable to connect to the processor: %w", err)
	}
	defer transport.Close()

	orDefault := func(s, fallback string) string {
		if s == "" {
			return fallback
		}
		return s
	}
	fps := vcfg.MaxFPS
	if fps == 0 {
		fps = 15
	}
	var dmu sync.Mutex
	display := &pb.DeviceDisplayMessage{
		Width: proto.Int32(1), Height: proto.Int32(1), Density: proto.Float32(1), Xdpi: proto.Float32(96), Ydpi: proto.Float32(96),
		Fps: proto.Float32(float32(fps)), Url: proto.String(ScreenURL(vcfg.URLPattern, vcfg.PublicIP, ports[0], v.Serial, cfg.Provider)),
	}
	name := orDefault(v.Name, "Generic VNC Device")
	identity := func() []byte {
		dmu.Lock()
		defer dmu.Unlock()
		return wire.MustPack(&pb.DeviceIdentityMessage{
			Serial: proto.String(v.Serial), Platform: proto.String(orDefault(v.OS, "VNC")), Manufacturer: proto.String("VNC"),
			Model: proto.String(name), MarketName: proto.String(name), Product: proto.String(orDefault(v.Model, "VNC")),
			Version: proto.String(""), Abi: proto.String(""), Sdk: proto.String(""),
			Display: proto.Clone(display).(*pb.DeviceDisplayMessage), Phone: &pb.DevicePhoneMessage{},
		}, "")
	}

	groupTimeout := cfg.GroupTimeout
	if v.GroupTimeout != 0 {
		groupTimeout = v.GroupTimeout
	}
	group := device.NewGroup(v.Serial, groupTimeout, transport, log)
	if cfg.OnBusy != nil {
		group.OnJoin(func(e device.JoinEvent) { cfg.OnBusy(v.Serial, true, e.Owner.Email, "") })
		group.OnLeave(func(_ device.Owner, reason string) { cfg.OnBusy(v.Serial, false, "", reason) })
		defer cfg.OnBusy(v.Serial, false, "", "device_absent")
	}
	transport.Router.On(&pb.ProbeMessage{}, func(string, proto.Message, []byte) { transport.Send(wire.Global, identity()) })
	// The VNC worker announces itself again on every registration (vnc-device/plugins/solo.ts)
	registered := func() {
		transport.Send(wire.Global, identity())
		transport.Send(wire.Global, wire.MustPack(&pb.DevicePresentMessage{Serial: proto.String(v.Serial)}, ""))
		device.Ready(transport, v.Serial)
	}

	fatal := make(chan error, 1)
	link := control.New(&slogWriter{log: log, onEvent: func(event map[string]any) {
		switch event["type"] {
		case "size":
			width, _ := event["width"].(float64)
			height, _ := event["height"].(float64)
			dmu.Lock()
			display.Width, display.Height = proto.Int32(int32(width)), proto.Int32(int32(height))
			url := display.GetUrl()
			dmu.Unlock()
			transport.Send(wire.Global, wire.MustPack(&pb.SizeIosDevice{
				Id: proto.String(v.Serial), Width: proto.Float64(width), Height: proto.Float64(height), Scale: proto.Int32(1), Url: proto.String(url),
			}, ""))
		case "fatal":
			select {
			case fatal <- fmt.Errorf("screen: %v", event["message"]):
			default:
			}
		}
	}}, &slogWriter{log: log})
	leases := &screen.Leases{}
	group.OnJoin(func(e device.JoinEvent) { leases.Set(leaseOf(e), screen.Join) })
	group.OnRenew(func(e device.JoinEvent) { leases.Set(leaseOf(e), screen.Renew) })
	group.OnLeave(func(device.Owner, string) { leases.Set(nil, screen.Leave) })
	stream := vnc.NewStream(vnc.Config{
		Serial: v.Serial, Port: ports[0], Secret: vcfg.Secret, PingInterval: vcfg.PingInterval,
		Session: vnc.SessionConfig{Host: v.Host, Port: v.Port, Password: v.Password, Quality: vcfg.Quality,
			MaxFPS: fps, ConnectTimeout: vcfg.ConnectTimeout},
	}, link, leases)
	server := &screen.Server{Log: link, Handle: stream.Handle}
	if _, err := server.Listen(ports[0]); err != nil {
		return fmt.Errorf("unable to serve the screen: %w", err)
	}
	defer func() {
		stream.Close()
		server.Close()
	}()
	vncInput(transport, stream)

	timeout := cfg.RegisterTimeout
	if timeout == 0 {
		timeout = 15 * time.Second
	}
	if err := device.Register(ctx, transport, device.Introduction{
		Serial: v.Serial, Provider: cfg.Provider, Status: device.StatusOf("device"), DeviceType: orDefault(v.Model, "VNC"),
	}, timeout); err != nil {
		return fmt.Errorf("registration for device %s failed: %w", v.Serial, err)
	}
	// Register took the handler over for its wait: put the announcement back
	transport.Router.On(&pb.DeviceRegisteredMessage{}, func(string, proto.Message, []byte) { registered() })
	registered()
	defer func() {
		group.Leave("device_absent")
		device.Absent(transport, v.Serial)
	}()
	interval := cfg.HeartbeatInterval
	if interval == 0 {
		interval = 10 * time.Second
	}
	go device.Heartbeat(ctx, transport, v.Serial, interval)
	if cfg.OnReady != nil {
		cfg.OnReady(v.Serial)
	}
	select {
	case <-ctx.Done():
		return nil
	case err := <-fatal:
		return err
	}
}

// vncInput sends the touch and key messages of the owner to the VNC session.
// Only the first contact moves the pointer.
func vncInput(transport *device.Transport, stream *vnc.Stream) {
	session := func(fn func(*vnc.Session)) {
		if s := stream.Session(); s != nil {
			fn(s)
		}
	}
	transport.Router.On(&pb.TouchDownMessage{}, func(_ string, m proto.Message, _ []byte) {
		if t := m.(*pb.TouchDownMessage); t.GetContact() == 0 {
			session(func(s *vnc.Session) { s.Pointer(float64(t.GetX()), float64(t.GetY()), 1) })
		}
	})
	transport.Router.On(&pb.TouchMoveMessage{}, func(_ string, m proto.Message, _ []byte) {
		if t := m.(*pb.TouchMoveMessage); t.GetContact() == 0 {
			session(func(s *vnc.Session) { s.Pointer(float64(t.GetX()), float64(t.GetY()), -1) })
		}
	})
	transport.Router.On(&pb.TouchUpMessage{}, func(_ string, m proto.Message, _ []byte) {
		if m.(*pb.TouchUpMessage).GetContact() == 0 {
			session(func(s *vnc.Session) { s.ReleasePointer() })
		}
	})
	transport.Router.On(&pb.TouchResetMessage{}, func(string, proto.Message, []byte) {
		session(func(s *vnc.Session) { s.Reset() })
	})
	transport.Router.On(&pb.TypeMessage{}, func(_ string, m proto.Message, _ []byte) {
		var keysyms []uint32
		for _, r := range m.(*pb.TypeMessage).GetText() {
			keysyms = append(keysyms, CharKeySym(r))
		}
		session(func(s *vnc.Session) { s.Type(keysyms) })
	})
	key := func(name string, down bool) {
		if code, ok := KeySym(name); ok {
			session(func(s *vnc.Session) { s.Key(code, down) })
		}
	}
	transport.Router.On(&pb.KeyDownMessage{}, func(_ string, m proto.Message, _ []byte) { key(m.(*pb.KeyDownMessage).GetKey(), true) })
	transport.Router.On(&pb.KeyUpMessage{}, func(_ string, m proto.Message, _ []byte) { key(m.(*pb.KeyUpMessage).GetKey(), false) })
}
