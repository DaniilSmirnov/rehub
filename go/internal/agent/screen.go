package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"regexp"
	"strconv"
	"strings"
	"sync"

	"github.com/DaniilSmirnov/rehub/go/internal/android"
	"github.com/DaniilSmirnov/rehub/go/internal/control"
	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/screen"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"google.golang.org/protobuf/proto"
)

// ScreenConfig is the screen stream of every Android device of a provider.
type ScreenConfig struct {
	// Signs the screen tokens (--secret)
	Secret string
	// --screen-ws-url-pattern, e.g. ws://${publicIp}:${publicPort}
	URLPattern string
	PublicIP   string
	Quality    int
	FrameRate  float64
	// minicap-bin or minicap-apk
	Grabber   string
	BitRate   int
	Resources Resources
}

// templateVar is a variable of a lodash template: ${name} or <%= name %>
var templateVar = regexp.MustCompile(`\$\{\s*(\w+)\s*\}|<%=\s*(\w+)\s*%>`)

// FillTemplate fills the variables of a URL pattern, which the Node units
// read as lodash templates; a variable it does not know stays as written.
func FillTemplate(pattern string, vars map[string]string) string {
	return templateVar.ReplaceAllStringFunc(pattern, func(match string) string {
		m := templateVar.FindStringSubmatch(match)
		name := m[1] + m[2]
		if v, ok := vars[name]; ok {
			return v
		}
		return match
	})
}

// ScreenURL fills the URL pattern the way screen-ws-url.ts does.
func ScreenURL(pattern, publicIP string, port int, serial, provider string) string {
	return FillTemplate(pattern, map[string]string{
		"publicIp": publicIP, "publicPort": strconv.Itoa(port), "serial": serial, "provider": provider,
	})
}

// slogWriter turns the screen packages' "<level> message" lines into slog
// records, and their events into calls.
type slogWriter struct {
	log     *slog.Logger
	onEvent func(map[string]any)
	mu      sync.Mutex
	buf     bytes.Buffer
}

func (w *slogWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.buf.Write(p)
	for {
		line, err := w.buf.ReadString('\n')
		if err != nil {
			w.buf.WriteString(line)
			return len(p), nil
		}
		line = strings.TrimSuffix(line, "\n")
		if w.onEvent != nil {
			var event map[string]any
			if json.Unmarshal([]byte(line), &event) == nil {
				w.onEvent(event)
			}
			continue
		}
		level, message, _ := strings.Cut(line, " ")
		switch level {
		case "error":
			w.log.Error(message)
		case "warn":
			w.log.Warn(message)
		case "debug":
			w.log.Debug(message)
		default:
			w.log.Info(message)
		}
	}
}

func leaseOf(e device.JoinEvent) *screen.Lease {
	lease := &screen.Lease{Email: e.Owner.Email}
	if e.Usage != "" {
		usage := e.Usage
		lease.Usage = &usage
	}
	return lease
}

// Screen is the screen stream plugin (plugins/screen/stream.ts).
type Screen struct {
	Config    ScreenConfig
	Provider  string
	installed Installed
}

// MinicapApk is the minicap apk launcher once Prepare pushed it.
func (s *Screen) MinicapApk() string { return s.installed.MinicapApk }

// Prepare pushes the screen tools and sets the display URL, before the device
// registers, so the identity carries the URL.
func (s *Screen) Prepare(ctx context.Context, d *Device) error {
	installed, err := s.Config.Resources.Install(ctx, d.ADB, ABIOf(d.Props))
	if err != nil {
		return err
	}
	s.installed = installed
	d.Identity.Display.Url = proto.String(ScreenURL(s.Config.URLPattern, s.Config.PublicIP, d.Ports[0], d.Serial, s.Provider))
	return nil
}

// Run serves the screen WebSocket on the device's first port until ctx ends
// or the stream fails.
func (s *Screen) Run(ctx context.Context, d *Device) error {
	cfg, installed := s.Config, s.installed
	display := d.Identity.GetDisplay()
	fatal := make(chan error, 1)
	link := control.New(&slogWriter{log: d.Log, onEvent: func(event map[string]any) {
		if event["type"] == "fatal" {
			select {
			case fatal <- fmt.Errorf("screen: %v", event["message"]):
			default:
			}
		}
	}}, &slogWriter{log: d.Log})

	leases := &screen.Leases{}
	if lease := d.Group.Lease(); lease != nil {
		leases.Set(&screen.Lease{Email: lease.Email, Usage: lease.Usage}, screen.Join)
	}
	d.Group.OnJoin(func(e device.JoinEvent) { leases.Set(leaseOf(e), screen.Join) })
	d.Group.OnRenew(func(e device.JoinEvent) { leases.Set(leaseOf(e), screen.Renew) })
	d.Group.OnLeave(func(device.Owner, string) { leases.Set(nil, screen.Leave) })

	stream := android.NewStream(android.Config{
		Serial: d.Serial, Port: d.Ports[0], Secret: cfg.Secret,
		RealWidth: int(display.GetWidth()), RealHeight: int(display.GetHeight()),
		Rotation: int(display.GetRotation()), Quality: cfg.Quality, FrameRate: cfg.FrameRate,
		MinicapBin: installed.MinicapBin, MinicapApk: installed.MinicapApk, Grabber: cfg.Grabber,
		ScrcpyJar: installed.ScrcpyJar, ScrcpyVersion: ScrcpyVersion, ScrcpyBitRate: cfg.BitRate,
		Silent: d.Overrides.Silent,
	}, d.ADB, link, leases)
	d.OnRotation(stream.UpdateRotation)
	d.Transport.Router.On(&pb.ChangeQualityMessage{}, func(_ string, m proto.Message, _ []byte) {
		stream.ChangeQuality(int(m.(*pb.ChangeQualityMessage).GetQuality()))
	})

	server := &screen.Server{Log: link, Handle: stream.Handle}
	if _, err := server.Listen(d.Ports[0]); err != nil {
		return fmt.Errorf("unable to serve the screen: %w", err)
	}
	d.Log.Info("screen WebSocket listening", "port", d.Ports[0], "url", display.GetUrl())
	streamCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	go stream.Run(streamCtx)
	defer func() {
		stream.Close()
		server.Close()
	}()
	select {
	case <-ctx.Done():
		return nil
	case err := <-fatal:
		return err
	}
}
