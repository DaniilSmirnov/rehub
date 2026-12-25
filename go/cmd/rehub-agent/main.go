// rehub-agent is the Go provider: it serves every Android device of an adb
// server from one process, speaking the same protocol as `stf provider` and
// its device workers; `rehub-agent ios` does the same for the iPhones go-ios
// sees. See doc/go-agent.md.
package main

import (
	"context"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/agent"
	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/provider"
	"github.com/DaniilSmirnov/rehub/go/internal/srv"
	"github.com/DaniilSmirnov/rehub/go/internal/zmq"
)

// list is a flag given several times, or once with values separated by commas
type list []string

func (l *list) String() string { return strings.Join(*l, ",") }
func (l *list) Set(v string) error {
	for _, s := range strings.Split(v, ",") {
		if s = strings.TrimSpace(s); s != "" {
			*l = append(*l, s)
		}
	}
	return nil
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) > 0 && args[0] == "ios" {
		return runIOS(args[1:])
	}
	flags := flag.NewFlagSet("rehub-agent", flag.ContinueOnError)
	var processors, serials, cleanupFolders, clearPackages list
	hostname, _ := os.Hostname()
	var (
		name        = flags.String("name", hostname, "name of the provider")
		adbHost     = flags.String("adb-host", "127.0.0.1", "adb server host")
		adbPort     = flags.Int("adb-port", 5037, "adb server port")
		autostart   = flags.Bool("adb-autostart", false, "start the adb server when it is down (only for an adb server on this host)")
		adbPath     = flags.String("adb-path", "adb", "adb binary that -adb-autostart runs")
		idle        = flags.Int("idle-device-reconnect", 0, "reconnect a device idle this many minutes; 0 never")
		allowRemote = flags.Bool("allow-remote", false, "serve devices connected over TCP (host:port serials)")
		minPort     = flags.Int("min-port", 7400, "lowest port to give devices")
		maxPort     = flags.Int("max-port", 7700, "highest port to give devices")
		heartbeat   = flags.Int("heartbeat-interval", 10000, "heartbeat interval in milliseconds")
		bootTimeout = flags.Int("boot-complete-timeout", 60000, "milliseconds a device may take to finish booting")
		groupTTL    = flags.Int("group-timeout", 900, "seconds of inactivity before a device is released")
		publicIP    = flags.String("public-ip", "localhost", "address clients reach the device ports at")
		connectPat  = flags.String("connect-url-pattern", "${publicIp}:${publicPort}", "URL pattern shown for adb connect; empty asks the processor for the public adb port")
		urlPattern  = flags.String("screen-ws-url-pattern", "ws://${publicIp}:${publicPort}", "screen WebSocket URL pattern")
		quality     = flags.Int("screen-jpeg-quality", 80, "JPEG quality of the screen")
		frameRate   = flags.Float64("screen-frame-rate", 20, "screen frames a second; 0 is unlimited")
		grabber     = flags.String("screen-grabber", "minicap-bin", "minicap-bin or minicap-apk")
		needScrcpy  = flags.Bool("need-scrcpy", false, "stream the screen as H.264 with scrcpy, falling back to minicap")
		secretFlag  = flags.String("secret", os.Getenv("SECRET"), "secret of the auth JSON Web Tokens (default $SECRET)")
		root        = flags.String("resources-root", ".", "directory holding vendor/ and node_modules/ (scrcpy, STFService, minicap, minitouch)")
		bitRate     = flags.Int("scrcpy-bit-rate", 8_000_000, "scrcpy H.264 bit rate at JPEG quality 80")
		storageURL  = flags.String("storage-url", "http://localhost:7100/", "URL of the storage unit")
		muteMaster  = flags.String("mute-master", "never", "mute the master volume: always, inuse or never")
		screenReset = flags.Bool("screen-reset", true, "go home and clean up the browser when a user releases a device")
		deviceCode  = flags.String("device-code", "0000", "PIN or pattern code that unlocks devices")
		emuReset    = flags.Bool("emulator-reset-on-release", true, "restart an emulator from its clean state when released")
		cleanup     = flags.Bool("cleanup", true, "uninstall apps a user installed and clean up when released")
		cleanupBT   = flags.Bool("cleanup-disable-bluetooth", false, "disable Bluetooth during cleanup")
		cleanupBond = flags.Bool("cleanup-bluetooth-bonds", false, "remove Bluetooth bonds during cleanup")
		cleanupSet  = flags.Bool("cleanup-reset-settings", false, "reset font size, animations and rotation during cleanup")
		enableAPI   = flags.Bool("enable-api", false, "start the HTTP API for connecting remote adb and VNC devices on demand")
		apiHost     = flags.String("api-host", "127.0.0.1", "address the provider API listens on")
		apiPort     = flags.Int("api-port", 7130, "port the provider API listens on")
		apiToken    = flags.String("api-token", "", "bearer token of the provider API; required outside loopback")
		apiRecovery = flags.Int("api-recovery-timeout", 30, "seconds an API device may stay offline or without a working agent before it is disconnected")
		pingMs      = flags.Int("screen-ping-interval", 30000, "milliseconds between pings of a screen WebSocket")
		vncTimeout  = flags.Int("vnc-connect-timeout", 10000, "milliseconds to connect to a VNC server")
		vncFPS      = flags.Float64("vnc-max-fps", 15, "most VNC frames a second")
		rebootEvery = flags.Int("cleanup-reboot-every", 0, "reboot after every this many sessions; 0 never")
	)
	flags.Var(&cleanupFolders, "cleanup-folder", "folder whose contents cleanup removes; repeatable")
	flags.Var(&clearPackages, "cleanup-clear-packages", "package whose data cleanup clears; repeatable")
	flags.Var(&processors, "connect-processor", "processor ROUTER endpoint (tcp://host:port or srv+tcp://name); repeatable")
	var avds list
	flags.Var(&avds, "emulator-avd", "Android emulator (AVD name) to start and keep running; repeatable")
	emuBinary := flags.String("emulator-binary", "emulator", "emulator binary that -emulator-avd runs")
	emuArgs := flags.String("emulator-args", "", "more arguments for every emulator, separated by spaces")
	flags.Var(&serials, "serial", "serve only these serials; repeatable")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if len(processors) == 0 {
		return fmt.Errorf("-connect-processor is required")
	}
	if strings.Contains(*adbHost, ":") {
		return fmt.Errorf("specify -adb-host without a port")
	}

	log := slog.New(slog.NewTextHandler(os.Stderr, nil)).With("provider", *name)
	keys := zmq.CurveKeys(os.Getenv("ZMQ_SECRET"))
	// One processor for every device of the provider, as lib/units/provider does
	processor, err := srv.First(context.Background(), net.DefaultResolver, processors)
	if err != nil {
		return fmt.Errorf("unable to resolve the processor endpoint: %w", err)
	}
	if err := zmq.CheckEndpoint(processor, keys != nil); err != nil {
		return err
	}
	log.Info("devices will connect to processor", "endpoint", processor)

	secret := *secretFlag
	if secret == "" {
		return fmt.Errorf("-secret or SECRET is required: screen tokens are signed with it")
	}
	screenCfg := agent.ScreenConfig{
		Secret: secret, URLPattern: *urlPattern, PublicIP: *publicIP,
		Quality: *quality, FrameRate: *frameRate, Grabber: *grabber, BitRate: *bitRate,
		Resources: agent.Resources{Root: *root, Scrcpy: *needScrcpy},
	}

	if _, err := agent.CheckCleanupFolders(cleanupFolders); err != nil {
		return err
	}
	if _, err := agent.CheckClearPackages(clearPackages); err != nil {
		return err
	}
	switch *muteMaster {
	case "always", "inuse", "never":
	default:
		return fmt.Errorf("-mute-master must be always, inuse or never")
	}

	var ports []int
	for p := *minPort; p <= *maxPort; p++ {
		ports = append(ports, p)
	}
	var emulators *provider.Emulators
	if len(avds) > 0 {
		emulators = &provider.Emulators{Binary: *emuBinary, AVDs: avds, ExtraArgs: strings.Fields(*emuArgs), Log: log.With("unit", "emulators")}
		if err := emulators.Check(); err != nil {
			return err
		}
	}
	var p *provider.Provider
	cfg := agent.Config{
		OnBusy:  func(serial string, busy bool, email, reason string) { p.SetBusy(serial, busy, email, reason) },
		OnReady: func(serial string) { p.Ready(serial) },
		Overrides: func(serial string) *agent.Overrides {
			o := p.Overrides(serial)
			if o == nil {
				return nil
			}
			return &agent.Overrides{Silent: o.Silent, SilentAllowedEmail: o.SilentAllowedEmail, GroupTimeout: o.GroupTimeout,
				ConnectURL: o.ConnectURL, GroupID: o.GroupID, HideHeader: o.HideHeader}
		},
		Provider:          *name,
		ADBAddr:           net.JoinHostPort(*adbHost, strconv.Itoa(*adbPort)),
		Endpoints:         []string{processor},
		Keys:              keys,
		HeartbeatInterval: time.Duration(*heartbeat) * time.Millisecond,
		GroupTimeout:      time.Duration(*groupTTL) * time.Second,
		BootTimeout:       time.Duration(*bootTimeout) * time.Millisecond,
		Log:               log,
		Plugins: func(serial string) []agent.Plugin {
			screen := &agent.Screen{Config: screenCfg, Provider: *name}
			return []agent.Plugin{
				&agent.Android{
					APK:           filepath.Join(*root, "vendor/STFService/STFService.apk"),
					MuteMaster:    *muteMaster,
					ScreenReset:   *screenReset,
					DeviceCode:    *deviceCode,
					EmulatorReset: *emuReset && emulators.Owns(serial),
					Storage:       agent.Storage{URL: *storageURL},
					MinicapApk:    screen.MinicapApk,
					Cleanup: agent.Cleanup{
						Enabled: *cleanup, Folders: cleanupFolders, ClearPackages: clearPackages,
						DisableBluetooth: *cleanupBT, BluetoothBonds: *cleanupBond,
						ResetSettings: *cleanupSet, RebootEvery: *rebootEvery,
					},
				},
				screen,
				&agent.Touch{Root: *root},
				&agent.Connect{Root: *root, URLPattern: *connectPat, PublicIP: *publicIP, Provider: *name},
			}
		},
	}
	var startServer func(context.Context) error
	if *autostart {
		switch *adbHost {
		case "localhost", "127.0.0.1", "::1", "0.0.0.0":
			log.Info("adb server autostart is enabled", "adb", *adbPath)
			startServer = func(ctx context.Context) error {
				ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
				defer cancel()
				out, err := exec.CommandContext(ctx, *adbPath, "-P", strconv.Itoa(*adbPort), "start-server").CombinedOutput()
				if err != nil {
					return fmt.Errorf("%s start-server: %w: %s", *adbPath, err, strings.TrimSpace(string(out)))
				}
				return nil
			}
		default:
			log.Warn("-adb-autostart only works for an adb server on this host", "adb-host", *adbHost)
		}
	}
	vncCfg := agent.VNCConfig{
		Secret: secret, URLPattern: *urlPattern, PublicIP: *publicIP, Quality: *quality,
		PingInterval: time.Duration(*pingMs) * time.Millisecond, MaxFPS: *vncFPS,
		ConnectTimeout: time.Duration(*vncTimeout) * time.Millisecond,
	}
	p = provider.New(provider.Options{
		Name: *name,
		Worker: func(ctx context.Context, req *provider.WorkerRequest, serial string, ports []int) error {
			v := agent.VNCDevice{Serial: serial, Host: req.Host, Port: req.Port, Name: req.Name, OS: req.OS, Model: req.Model}
			if req.Password != nil {
				v.Password = *req.Password
			}
			if req.IdleTTL != nil {
				v.GroupTimeout = time.Duration(*req.IdleTTL * float64(time.Second))
			}
			return agent.RunVNC(ctx, cfg, vncCfg, v, ports)
		},
		StartServer: startServer,
		Health:      provider.HealthOptions{IdleReconnect: time.Duration(*idle) * time.Minute},
		ADBAddr:     net.JoinHostPort(*adbHost, strconv.Itoa(*adbPort)),
		AllowRemote: *allowRemote,
		Serials:     serials,
		Log:         log,
		Agent: func(ctx context.Context, serial string, ports []int) error {
			return agent.RunAndroid(ctx, cfg, serial, ports)
		},
	}, provider.NewPool(ports))

	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()
	log.Info("tracking devices", "adb", net.JoinHostPort(*adbHost, strconv.Itoa(*adbPort)), "processor", processors)
	control, err := device.Dial(*name, provider.ControlSerial, []string{processor}, keys, log)
	if err != nil {
		return err
	}
	go p.ServeControl(ctx, control)
	p.Remote.RecoveryTimeout = time.Duration(*apiRecovery) * time.Second
	if *enableAPI {
		apiErr := make(chan error, 1)
		go func() {
			apiErr <- p.ServeAPI(ctx, provider.APIOptions{Host: *apiHost, Port: *apiPort, Token: *apiToken})
		}()
		select {
		case err := <-apiErr:
			if err != nil {
				return err
			}
		case <-time.After(200 * time.Millisecond):
		}
	}
	if emulators != nil {
		log.Info("starting emulators", "serials", emulators.Serials())
		emulatorsDone := make(chan struct{})
		go func() { emulators.Run(ctx); close(emulatorsDone) }()
		defer func() { <-emulatorsDone }()
	}
	p.Run(ctx)
	log.Info("stopped")
	return nil
}
