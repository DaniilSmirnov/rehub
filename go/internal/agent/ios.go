package agent

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"

	"google.golang.org/protobuf/proto"

	"github.com/DaniilSmirnov/rehub/go/internal/auth"
	"github.com/DaniilSmirnov/rehub/go/internal/control"
	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/ios"
	"github.com/DaniilSmirnov/rehub/go/internal/ios/goios"
	"github.com/DaniilSmirnov/rehub/go/internal/ios/usbmux"
	"github.com/DaniilSmirnov/rehub/go/internal/ios/wda"
	"github.com/DaniilSmirnov/rehub/go/internal/screen"
	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
)

// Ports of an iOS device, in the order the provider hands them out
const (
	IOSScreenPort = iota
	IOSConnectPort
	IOSWDAPort
	IOSMJPEGPort
	IOSPortsPerDevice
)

// IOSConfig is what the iOS agents of a provider share, besides Config
// (lib/units/ios-device, go-ios backend).
type IOSConfig struct {
	Tool   goios.Tool
	Usbmux *usbmux.Dialer
	WDA    goios.WDA // BundleID and runner; the ports are the device's
	// Where WDA is reached once forwarded
	WDAHost           string
	Secret            string
	URLPattern        string
	ConnectURLPattern string
	PublicIP          string
	Storage           *Storage
	// devices.json of ios-device: market names by product type
	ModelsFile string
	// Launch starts WDA and forwards its ports; it gives a channel that gets
	// an error when WDA stops. nil runs `ios runwda` and forwards over usbmuxd.
	Launch func(ctx context.Context, udid string, wdaPort, mjpegPort int, silent bool, log *slog.Logger) (<-chan error, error)
	// Describe reads the device; nil runs `ios info`
	Describe func(ctx context.Context, udid string) (goios.Description, error)
	// Reboot restarts the device; nil runs pymobiledevice3 as the Node worker does
	Reboot func(ctx context.Context, udid string) error
	// How long WDA may take to answer after it starts; 0 is 100 s
	WDATimeout time.Duration
	// Wait after starting WDA before asking it; 0 is 5 s
	WDASettle time.Duration
}

var (
	modelsOnce sync.Once
	models     map[string]string
)

// MarketNameIOS is the name of a product type ("iPhone14,2"), from devices.json.
func MarketNameIOS(file, productType string) string {
	if productType == "" {
		return ""
	}
	modelsOnce.Do(func() {
		models = map[string]string{}
		data, err := os.ReadFile(file)
		if err != nil {
			return
		}
		var list []struct {
			DeviceID   string `json:"device_id"`
			FullFamily string `json:"full_family"`
		}
		json.Unmarshal(data, &list)
		for _, d := range list {
			models[d.DeviceID] = d.FullFamily
		}
	})
	if name, ok := models[productType]; ok {
		return name
	}
	return productType
}

func (c *IOSConfig) launch(ctx context.Context, udid string, wdaPort, mjpegPort int, silent bool, log *slog.Logger) (<-chan error, error) {
	if c.Launch != nil {
		return c.Launch(ctx, udid, wdaPort, mjpegPort, silent, log)
	}
	// The worker's raw WDA and MJPEG stay private for a silent device
	bind := ""
	if silent {
		bind = "127.0.0.1"
	}
	mux := c.Usbmux
	if mux == nil {
		mux = &usbmux.Dialer{}
	}
	for _, port := range []int{wdaPort, mjpegPort} {
		if _, _, err := mux.Forward(ctx, net.JoinHostPort(bind, fmt.Sprint(port)), udid, port, log); err != nil {
			return nil, fmt.Errorf("unable to forward port %d: %w", port, err)
		}
	}
	if err := c.Tool.MountImage(ctx, udid); err != nil {
		log.Warn("Developer image not mounted, WDA may fail to start", "err", err)
	}
	w := c.WDA
	w.Port, w.MJPEGPort = wdaPort, mjpegPort
	cmd := c.Tool.RunWDA(ctx, udid, w)
	cmd.Cancel = func() error { return cmd.Process.Signal(os.Interrupt) }
	cmd.WaitDelay = 10 * time.Second
	stderr, _ := cmd.StderrPipe()
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("unable to start go-ios runwda: %w", err)
	}
	go func() {
		scanner := bufio.NewScanner(stderr)
		for scanner.Scan() {
			log.Info("runwda: " + scanner.Text())
		}
	}()
	exited := make(chan error, 1)
	go func() {
		err := cmd.Wait()
		exited <- fmt.Errorf("go-ios runwda exited: %v", err)
	}()
	return exited, nil
}

// waitWDA waits for WDA's /status to report success.
func waitWDA(ctx context.Context, base string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	var last error
	for {
		last = func() error {
			rctx, cancel := context.WithTimeout(ctx, 5*time.Second)
			defer cancel()
			req, _ := http.NewRequestWithContext(rctx, http.MethodGet, base+"/status", nil)
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				return err
			}
			defer resp.Body.Close()
			var status struct {
				Value struct {
					State string `json:"state"`
				} `json:"value"`
			}
			if err := json.NewDecoder(resp.Body).Decode(&status); err != nil || status.Value.State != "success" {
				return fmt.Errorf("WebDriverAgent error: invalid state")
			}
			return nil
		}()
		if last == nil {
			return nil
		}
		if time.Now().After(deadline) {
			return last
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(time.Second):
		}
	}
}

// RunIOS serves one iPhone until ctx ends (lib/units/ios-device/index.ts with
// the go-ios backend). ports are IOSPortsPerDevice ports: screen, connect,
// WDA and MJPEG.
func RunIOS(ctx context.Context, cfg Config, icfg IOSConfig, udid string, ports []int) error {
	if len(ports) < IOSPortsPerDevice {
		return fmt.Errorf("an iOS device needs %d ports", IOSPortsPerDevice)
	}
	log := cfg.Log.With("serial", udid)
	var over Overrides
	if cfg.Overrides != nil {
		if o := cfg.Overrides(udid); o != nil {
			over = *o
		}
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	wdaPort, mjpegPort := ports[IOSWDAPort], ports[IOSMJPEGPort]
	exited, err := icfg.launch(ctx, udid, wdaPort, mjpegPort, over.Silent, log)
	if err != nil {
		return err
	}
	host := icfg.WDAHost
	if host == "" {
		host = "127.0.0.1"
	}
	settle := icfg.WDASettle
	if settle == 0 {
		settle = 5 * time.Second
	}
	timeout := icfg.WDATimeout
	if timeout == 0 {
		timeout = 100 * time.Second
	}
	select {
	case <-ctx.Done():
		return nil
	case err := <-exited:
		return err
	case <-time.After(settle):
	}
	client := wda.New(host, wdaPort)
	if err := waitWDA(ctx, client.BaseURL, timeout); err != nil {
		return err
	}
	fatal := make(chan error, 4)
	fail := func(err error) {
		select {
		case fatal <- err:
		default:
		}
	}
	go func() {
		if err := <-exited; err != nil {
			fail(err)
		}
	}()

	transport, err := cfg.dial(udid, log)
	if err != nil {
		return fmt.Errorf("unable to connect to the processor: %w", err)
	}
	defer transport.Close()
	groupTimeout := cfg.GroupTimeout
	if over.GroupTimeout != 0 {
		groupTimeout = over.GroupTimeout
	}
	var silent *device.Silent
	if over.Silent {
		silent = transport.EnableSilent(device.SilentOptions{
			Provider: cfg.Provider, Serial: udid, AllowedEmails: over.SilentAllowedEmail,
			Timeout: groupTimeout, HideHeader: over.HideHeader,
		})
	}
	group := device.NewGroup(udid, groupTimeout, transport, log)
	d := &Device{Serial: udid, Ports: ports, Transport: transport, Group: group, Log: log, Overrides: over}
	registerTimeout := cfg.RegisterTimeout
	if registerTimeout == 0 {
		registerTimeout = 15 * time.Second
	}
	if err := device.Register(ctx, transport, device.Introduction{
		Serial: udid, Provider: cfg.Provider, Status: device.StatusOf("device"), IOS: true,
	}, registerTimeout); err != nil {
		return fmt.Errorf("registration for device %s failed: %w", udid, err)
	}
	status := func(s pb.DeviceStatus) {
		send(d, &pb.DeviceStatusMessage{Serial: proto.String(udid), Status: s.Enum()})
	}
	status(pb.DeviceStatus_CONNECTING)
	defer func() {
		if silent != nil {
			silent.Close()
		} else {
			group.Leave("device_absent")
		}
		device.Absent(transport, udid)
	}()

	// info
	describe := icfg.Describe
	if describe == nil {
		describe = icfg.Tool.Describe
	}
	info, err := describe(ctx, udid)
	if err != nil {
		return err
	}
	market := MarketNameIOS(icfg.ModelsFile, info.ProductType)
	if market == "" {
		market = info.Name
	}
	if market == "" {
		market = "unknown"
	}
	name := info.Name
	if name == "" {
		name = market
	}
	log.Info("Device name: " + name)
	platform, sdk := "unknown", "unknown"
	if fields := strings.Fields(info.OSVersion); len(fields) >= 2 {
		platform, sdk = fields[0], fields[1]
	}
	architecture := info.Architecture
	if architecture == "" {
		architecture = "unknown"
	}
	send(d, &pb.InitializeIosDeviceState{
		Serial: proto.String(udid), Status: device.StatusOf("device").Enum(),
		Ports: &pb.IosDevicePorts{ScreenPort: proto.Int32(int32(ports[IOSScreenPort])), ConnectPort: proto.Int32(int32(mjpegPort))},
		Options: &pb.UpdateIosDevice{Id: proto.String(udid), Name: proto.String(name), Platform: proto.String(platform),
			Architecture: proto.String(architecture), Sdk: proto.String(sdk), MarketName: proto.String(market),
			Service: &pb.IosServiceMessage{HasAPNS: proto.Bool(true)}},
	})
	screenURL := ScreenURL(icfg.URLPattern, icfg.PublicIP, ports[IOSScreenPort], udid, cfg.Provider)
	client.Events = wda.Events{
		Session: func(sdk string) {
			if sdk != "" {
				send(d, &pb.SdkIosVersion{Id: proto.String(udid), SdkVersion: proto.String(sdk)})
			}
		},
		Battery: func(state string, level int) {
			send(d, &pb.BatteryEvent{Serial: proto.String(udid), Status: proto.String(state), Health: proto.String("good"),
				Source: proto.String("usb"), Level: proto.Uint32(uint32(level)), Scale: proto.Uint32(1), Temp: proto.Float64(0), Voltage: proto.Float64(5)})
		},
		Rotation: func(_ string, degrees int) {
			if degrees != 0 {
				send(d, &pb.RotationEvent{Serial: proto.String(udid), Rotation: proto.Int32(int32(degrees))})
			}
		},
		Display: func(display wda.Display) {
			send(d, &pb.SizeIosDevice{Id: proto.String(udid), Width: proto.Float64(display.Width), Height: proto.Float64(display.Height),
				Scale: proto.Int32(int32(display.Scale)), Url: proto.String(screenURL)})
		},
		Error: func(err error) { log.Error(err.Error()) },
	}

	iosInput(d, client)
	send(d, &pb.CapabilitiesMessage{Serial: proto.String(udid), HasTouch: proto.Bool(true), HasCursor: proto.Bool(false)})
	connect := &iosConnect{d: d, client: client, secret: icfg.Secret, port: ports[IOSConnectPort],
		url: ConnectURL(icfg.ConnectURLPattern, icfg.PublicIP, ports[IOSConnectPort], udid, cfg.Provider, "", "")}
	connect.register()
	defer connect.halt()
	logs := &iosLog{d: d, tool: icfg.Tool}
	logs.register()
	defer logs.stop()
	iosTools(d, client, icfg)

	// One session to read the device's details
	if _, err := client.StartSession(ctx); err != nil {
		log.Warn("WDA session failed", "err", err)
	}
	client.StopSession(ctx)
	group.OnJoin(func(device.JoinEvent) {
		go func() {
			started, _ := client.StartSession(ctx)
			if over.Silent && !started {
				fail(errors.New("Unable to start WDA session"))
			}
		}()
	})
	group.OnLeave(func(_ device.Owner, reason string) {
		if cfg.OnBusy != nil {
			cfg.OnBusy(udid, false, "", reason)
		}
		go func() {
			client.Lock(ctx)
			client.StopSession(ctx)
		}()
	})
	if cfg.OnBusy != nil {
		group.OnJoin(func(e device.JoinEvent) { cfg.OnBusy(udid, true, e.Owner.Email, "") })
		defer cfg.OnBusy(udid, false, "", "device_absent")
	}

	// screen
	link := control.New(&slogWriter{log: log, onEvent: func(event map[string]any) {
		if event["type"] != "viewer" {
			return
		}
		switch event["state"] {
		case "start":
			if !over.Silent {
				go client.StartSession(ctx)
			}
		case "end":
			go func() {
				if client.DeviceType() != wda.AppleTV && client.Orientation() != wda.Portrait {
					// Reset to portrait when the screen closes (#770)
					client.Rotate(ctx, wda.Portrait)
					select {
					case <-ctx.Done():
						return
					case <-time.After(2 * time.Second):
					}
				}
				client.StopSession(ctx)
			}()
		}
	}}, &slogWriter{log: log})
	leases := &screen.Leases{}
	group.OnJoin(func(e device.JoinEvent) { leases.Set(leaseOf(e), screen.Join) })
	group.OnRenew(func(e device.JoinEvent) { leases.Set(leaseOf(e), screen.Renew) })
	group.OnLeave(func(device.Owner, string) { leases.Set(nil, screen.Leave) })
	stream := ios.NewStream(ios.Config{Serial: udid, Port: ports[IOSScreenPort], Secret: icfg.Secret, Silent: over.Silent,
		MJPEGURL: fmt.Sprintf("http://%s:%d", host, mjpegPort)}, link, leases)
	server := &screen.Server{Log: link, Handle: stream.Handle}
	if _, err := server.Listen(ports[IOSScreenPort]); err != nil {
		return fmt.Errorf("unable to serve the screen: %w", err)
	}
	defer func() {
		stream.Close()
		server.Close()
	}()

	interval := cfg.HeartbeatInterval
	if interval == 0 {
		interval = 10 * time.Second
	}
	go device.Heartbeat(ctx, transport, udid, interval)
	go func() {
		failures := 0
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
			if client.HealthCheck(ctx) {
				failures = 0
				continue
			}
			if failures++; failures >= 4 {
				fail(errors.New("WDA request error: unable to get response"))
				return
			}
		}
	}()

	device.Ready(transport, udid)
	status(pb.DeviceStatus_ONLINE)
	if cfg.OnReady != nil {
		cfg.OnReady(udid)
	}
	log.Info("fully operational")
	select {
	case <-ctx.Done():
		return nil
	case err := <-fatal:
		if ctx.Err() != nil {
			return nil
		}
		return err
	}
}

// iosInput routes the UI's input to WDA (plugins/wda/index.ts).
func iosInput(d *Device, c *wda.Client) {
	bg := context.Background()
	on(d, &pb.KeyPressMessage{}, func(_ string, m *pb.KeyPressMessage, _ *wire.Replier) {
		go func() {
			if c.Orientation() == wda.Landscape && m.GetKey() == "home" {
				c.Rotate(bg, wda.Portrait)
			}
			c.PressButton(bg, m.GetKey())
		}()
	})
	on(d, &pb.DashboardOpenMessage{}, func(string, *pb.DashboardOpenMessage, *wire.Replier) { go c.PressButton(bg, "settings") })
	on(d, &pb.PhysicalIdentifyMessage{}, func(string, *pb.PhysicalIdentifyMessage, *wire.Replier) { go c.PressButton(bg, "finder") })
	on(d, &pb.TouchDownMessage{}, func(_ string, m *pb.TouchDownMessage, _ *wire.Replier) {
		c.TouchDown(float64(m.GetX()), float64(m.GetY()))
	})
	on(d, &pb.TouchMoveMessage{}, func(_ string, m *pb.TouchMoveMessage, _ *wire.Replier) {
		c.TouchMove(float64(m.GetX()), float64(m.GetY()))
	})
	on(d, &pb.TouchUpMessage{}, func(string, *pb.TouchUpMessage, *wire.Replier) { go c.TouchUp(bg) })
	on(d, &pb.TapDeviceTreeElement{}, func(_ string, m *pb.TapDeviceTreeElement, _ *wire.Replier) {
		go c.TapElement(bg, m.GetLabel())
	})
	on(d, &pb.TypeMessage{}, func(_ string, m *pb.TypeMessage, _ *wire.Replier) {
		if key := wda.AsciiKey(m.GetText()); key != "" {
			go c.TypeKey(bg, key)
		}
	})
	on(d, &pb.KeyDownMessage{}, func(_ string, m *pb.KeyDownMessage, _ *wire.Replier) {
		if m.GetKey() == "home" {
			go c.Home(bg)
			return
		}
		if key := wda.AsciiKey(m.GetKey()); key != "" {
			go c.TypeKey(bg, key)
		}
	})
	on(d, &pb.BrowserOpenMessage{}, func(channel string, m *pb.BrowserOpenMessage, reply *wire.Replier) {
		go func() {
			c.OpenURL(bg, m.GetUrl())
			d.Transport.Send(channel, reply.Okay("", nil))
		}()
	})
	on(d, &pb.RotateMessage{}, func(_ string, m *pb.RotateMessage, _ *wire.Replier) {
		go func() {
			c.Rotate(bg, wda.DegreesOrientation(int(m.GetRotation())))
			send(d, &pb.RotationEvent{Serial: proto.String(d.Serial), Rotation: proto.Int32(m.GetRotation())})
		}()
	})
	on(d, &pb.CopyMessage{}, func(channel string, _ *pb.CopyMessage, reply *wire.Replier) {
		go func() { d.Transport.Send(channel, reply.Okay(c.Clipboard(bg), nil)) }()
	})
}

var installedBundle = regexp.MustCompile(`(?i)Installed:?\s+([\w.-]+)`)

// iosTools are screenshots, apps, reboot and files (plugins/wda/index.ts,
// install.ts, reboot.ts, filesystem.ts).
func iosTools(d *Device, c *wda.Client, icfg IOSConfig) {
	bg := context.Background()
	on(d, &pb.ScreenCaptureMessage{}, func(channel string, m *pb.ScreenCaptureMessage, reply *wire.Replier) {
		go func() {
			png, err := c.Screenshot(bg)
			if err == nil {
				var file map[string]any
				file, err = icfg.Storage.Store(bg, "blob", fmt.Sprintf("%d_%s_screenshot.png", time.Now().UnixMilli(), d.Serial),
					"image/png", strings.NewReader(string(png)), m.GetJwt())
				if err == nil {
					d.Transport.Send(channel, reply.Okay("success", file))
					return
				}
			}
			d.Log.Error("iOS ScreenCaptureMessage error", "err", err)
			d.Transport.Send(channel, reply.Fail(err.Error(), nil))
		}()
	})
	on(d, &pb.InstallMessage{}, func(channel string, m *pb.InstallMessage, reply *wire.Replier) {
		go iosInstall(d, icfg, channel, m, reply)
	})
	on(d, &pb.UninstallIosMessage{}, func(channel string, m *pb.UninstallIosMessage, reply *wire.Replier) {
		go func() {
			if err := icfg.Tool.Uninstall(bg, d.Serial, m.GetPackageName()); err != nil {
				d.Transport.Send(channel, reply.Fail(err.Error(), nil))
				return
			}
			d.Transport.Send(channel, reply.Okay("", nil))
		}()
	})
	on(d, &pb.RebootMessage{}, func(channel string, _ *pb.RebootMessage, reply *wire.Replier) {
		d.Log.Info("Rebooting")
		go func() {
			reboot := icfg.Reboot
			if reboot == nil {
				reboot = func(ctx context.Context, udid string) error {
					return exec.CommandContext(ctx, "pymobiledevice3", "diagnostics", "restart", "--udid="+udid).Run()
				}
			}
			ctx, cancel := context.WithTimeout(bg, time.Minute)
			defer cancel()
			if err := reboot(ctx, d.Serial); err != nil {
				d.Log.Error("Reboot failed", "err", err)
				d.Transport.Send(channel, reply.Fail(err.Error(), nil))
				return
			}
			d.Transport.Send(channel, reply.Okay("", nil))
		}()
	})
	// idb's file access has no go-ios equivalent yet
	unsupported := func(channel string, reply *wire.Replier) {
		d.Transport.Send(channel, reply.Fail("File access is not supported with the go-ios backend", nil))
	}
	on(d, &pb.FileSystemGetMessage{}, func(channel string, _ *pb.FileSystemGetMessage, reply *wire.Replier) { unsupported(channel, reply) })
	on(d, &pb.FileSystemListMessage{}, func(channel string, _ *pb.FileSystemListMessage, reply *wire.Replier) { unsupported(channel, reply) })
}

// InstallErrorIOS maps a failed install to the reply the UI knows.
func InstallErrorIOS(err error) string {
	text := err.Error()
	switch {
	case strings.Contains(text, "ApplicationVerificationFailed"):
		return "INSTALL_ERROR_APP_SIGNING"
	case strings.Contains(text, "not in the bundles supported architectures"):
		return "INSTALL_ERROR_APP_ARCHITECTURE"
	}
	return "INSTALL_ERROR_UNKNOWN"
}

func iosInstall(d *Device, icfg IOSConfig, channel string, m *pb.InstallMessage, reply *wire.Replier) {
	d.Log.Info("Installing application", "href", m.GetHref())
	if m.GetJwt() == "" {
		d.Transport.Send(channel, reply.Fail("Authentication token required", nil))
		return
	}
	progress := func(data string, p uint32) { d.Transport.Send(channel, reply.Progress(data, p)) }
	progress("starting", 0)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
	defer cancel()
	path, err := func() (string, error) {
		body, _, err := icfg.Storage.Get(ctx, m.GetHref(), channel, m.GetJwt())
		if err != nil {
			return "", err
		}
		defer body.Close()
		file, err := os.CreateTemp("", "rehub-*.ipa")
		if err != nil {
			return "", err
		}
		defer file.Close()
		progress("pushing_app", 10)
		if _, err := io.Copy(file, body); err != nil {
			os.Remove(file.Name())
			return "", err
		}
		return file.Name(), nil
	}()
	if err != nil {
		d.Log.Error("Downloading the app failed", "err", err)
		d.Transport.Send(channel, reply.Fail("INSTALL_ERROR_UNKNOWN", nil))
		return
	}
	defer os.Remove(path)
	progress("pushing_app", 50)
	progress("installing_app", 60)
	done := make(chan struct{})
	go func() {
		guess := 60.0
		ticker := time.NewTicker(250 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				guess = min(95, guess+1.5*(95-guess)/35)
				progress("installing_app", uint32(guess+0.5))
			}
		}
	}()
	out, err := icfg.Tool.Install(ctx, d.Serial, path)
	close(done)
	if err != nil {
		d.Log.Error("Installation of package failed", "err", err)
		d.Transport.Send(channel, reply.Fail(InstallErrorIOS(err), nil))
		return
	}
	d.Transport.Send(channel, reply.Okay("INSTALL_SUCCEEDED", nil))
	if m.GetLaunch() {
		match := installedBundle.FindStringSubmatch(out)
		if match == nil {
			// go-ios does not report the bundle id it installed
			d.Log.Warn("Unable to detect bundle id from the install output")
			return
		}
		progress("launching_app", 100)
		if err := icfg.Tool.Launch(ctx, d.Serial, match[1]); err != nil {
			d.Log.Warn("Application launch after install failed", "err", err)
		}
	}
}

// iosLog streams the system log to the owner (plugins/devicelog.ts).
type iosLog struct {
	d    *Device
	tool goios.Tool
	mu   sync.Mutex
	cmd  *exec.Cmd
	// Starts a log stream; nil runs `ios syslog`
	start func(ctx context.Context) (io.ReadCloser, func(), error)
}

func (l *iosLog) register() {
	d := l.d
	on(d, &pb.LogcatStartMessage{}, func(channel string, _ *pb.LogcatStartMessage, reply *wire.Replier) {
		if err := l.begin(); err != nil {
			d.Log.Error("Error starting device logs", "err", err)
			l.stop()
			d.Transport.Send(channel, reply.Fail(err.Error(), nil))
			return
		}
		d.Transport.Send(channel, reply.Okay("success", nil))
	})
	on(d, &pb.LogcatStopMessage{}, func(channel string, _ *pb.LogcatStopMessage, reply *wire.Replier) {
		l.stop()
		d.Transport.Send(channel, reply.Okay("success", nil))
	})
	d.Group.OnLeave(func(device.Owner, string) { l.stop() })
}

func (l *iosLog) begin() error {
	l.stop()
	owner, err := l.d.Group.Owner()
	if err != nil {
		return err
	}
	cmd := l.tool.Syslog(context.Background(), l.d.Serial)
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	l.mu.Lock()
	l.cmd = cmd
	l.mu.Unlock()
	go func() {
		l.forward(out, owner.Group, func() bool {
			l.mu.Lock()
			defer l.mu.Unlock()
			return l.cmd == cmd
		})
		cmd.Wait()
	}()
	return nil
}

func (l *iosLog) forward(r io.Reader, channel string, current func() bool) {
	if channel == "" {
		channel = wire.Global
	}
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 64*1024), 1<<20)
	for scanner.Scan() {
		if !current() {
			return
		}
		entry, ok := goios.ParseSyslog(scanner.Text(), time.Now())
		if !ok {
			continue
		}
		l.d.Transport.Send(channel, wire.MustPack(&pb.DeviceLogcatEntryMessage{
			Serial: proto.String(l.d.Serial), Date: proto.Float64(float64(entry.Date.UnixMilli()) / 1000),
			Pid: proto.Uint32(uint32(entry.PID)), Tid: proto.Uint32(0), Priority: proto.Uint32(uint32(entry.Priority)),
			Tag: proto.String(entry.Tag), Message: proto.String(entry.Message),
		}, ""))
	}
}

func (l *iosLog) stop() {
	l.mu.Lock()
	cmd := l.cmd
	l.cmd = nil
	l.mu.Unlock()
	if cmd != nil && cmd.Process != nil {
		cmd.Process.Kill()
	}
}

// iosConnect serves WDA, behind the owner's token, for remote automation
// (plugins/wda/connect.ts with base-device/support/connector.ts).
type iosConnect struct {
	d      *Device
	client *wda.Client
	secret string
	port   int
	url    string

	mu      sync.Mutex
	server  *http.Server
	started bool
}

func (c *iosConnect) register() {
	d := c.d
	on(d, &pb.ConnectStartMessage{}, func(channel string, _ *pb.ConnectStartMessage, reply *wire.Replier) { c.start(channel, reply) })
	on(d, &pb.ConnectGetForwardUrlMessage{}, func(channel string, _ *pb.ConnectGetForwardUrlMessage, reply *wire.Replier) {
		c.mu.Lock()
		started := c.started
		c.mu.Unlock()
		if started {
			d.Transport.Send(channel, reply.Okay(c.url, nil))
			return
		}
		c.start(channel, reply)
	})
	on(d, &pb.ConnectStopMessage{}, func(channel string, _ *pb.ConnectStopMessage, reply *wire.Replier) {
		c.halt()
		d.Transport.Send(channel, reply.Okay("", nil))
		send(d, &pb.ConnectStoppedMessage{Serial: proto.String(d.Serial)})
	})
	d.Group.OnLeave(func(device.Owner, string) {
		c.mu.Lock()
		started := c.started
		c.mu.Unlock()
		if started {
			c.halt()
			send(d, &pb.ConnectStoppedMessage{Serial: proto.String(d.Serial)})
		}
	})
}

// Handler is the WDA proxy: only the owner's token gets through.
func (c *iosConnect) Handler() http.Handler {
	target, _ := url.Parse(c.client.BaseURL)
	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.ErrorHandler = func(w http.ResponseWriter, _ *http.Request, err error) {
		c.d.Log.Error("WDA Proxy error", "err", err)
		w.WriteHeader(http.StatusBadGateway)
		io.WriteString(w, "WDA unavailable")
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		user, err := auth.Decode(token, c.secret, time.Now())
		owner, ownerErr := c.d.Group.Owner()
		if !ok || err != nil || user.Watch != nil || ownerErr != nil || owner.Email != user.Email {
			w.WriteHeader(http.StatusForbidden)
			io.WriteString(w, "Forbidden")
			return
		}
		c.d.Group.Keepalive()
		proxy.ServeHTTP(w, r)
	})
}

func (c *iosConnect) start(channel string, reply *wire.Replier) {
	d := c.d
	err := func() error {
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.server != nil {
			c.started = true
			return nil
		}
		listener, err := net.Listen("tcp", fmt.Sprintf(":%d", c.port))
		if err != nil {
			return err
		}
		c.server = &http.Server{Handler: c.Handler(), ReadHeaderTimeout: 30 * time.Second}
		go c.server.Serve(listener)
		c.started = true
		return nil
	}()
	if err != nil || c.url == "" {
		if err == nil {
			err = errors.New("Remote connect URL is not configured")
		}
		d.Log.Error("Remote Connect failed", "err", err)
		c.halt()
		d.Transport.Send(channel, reply.Fail(err.Error(), nil))
		return
	}
	d.Transport.Send(channel, reply.Okay(c.url, nil))
	send(d, &pb.ConnectStartedMessage{Serial: proto.String(d.Serial), Url: proto.String(c.url)})
	d.Log.Info("Remote Connect started", "url", c.url)
}

func (c *iosConnect) halt() {
	c.mu.Lock()
	server := c.server
	c.server, c.started = nil, false
	c.mu.Unlock()
	if server != nil {
		server.Close()
	}
}
