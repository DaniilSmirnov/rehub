package main

import (
	"context"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"syscall"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/agent"
	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/ios/goios"
	"github.com/DaniilSmirnov/rehub/go/internal/ios/usbmux"
	"github.com/DaniilSmirnov/rehub/go/internal/provider"
	"github.com/DaniilSmirnov/rehub/go/internal/srv"
	"github.com/DaniilSmirnov/rehub/go/internal/zmq"
)

// runIOS is `rehub-agent ios`: the iPhones of this host through go-ios, as
// `stf ios-provider --ios-backend go-ios` serves them.
func runIOS(args []string) error {
	flags := flag.NewFlagSet("rehub-agent ios", flag.ContinueOnError)
	var processors, serials, silentEmails list
	hostname, _ := os.Hostname()
	var (
		name        = flags.String("name", hostname, "name of the provider")
		goIOS       = flags.String("go-ios-path", "ios", "the go-ios executable")
		usbmuxPath  = flags.String("usbmux-path", "", "usbmuxd socket; empty uses $USBMUXD_SOCKET_ADDRESS or /var/run/usbmuxd")
		bundleID    = flags.String("wda-bundle-id", "com.dhub.WebDriverAgentRunner", "bundle id of the WebDriverAgent installed on the devices")
		runnerID    = flags.String("wda-test-runner-bundle-id", "", "bundle id of its test runner (default: <wda-bundle-id>.xctrunner)")
		xctest      = flags.String("wda-xctest-config", "WebDriverAgentRunner.xctest", "XCTest config of the runner")
		minPort     = flags.Int("min-port", 8100, "lowest port to give devices; each takes 4")
		maxPort     = flags.Int("max-port", 8499, "highest port to give devices")
		heartbeat   = flags.Int("heartbeat-interval", 10000, "heartbeat interval in milliseconds")
		groupTTL    = flags.Int("group-timeout", 900, "seconds of inactivity before a device is released")
		publicIP    = flags.String("public-ip", "localhost", "address clients reach the device ports at")
		urlPattern  = flags.String("screen-ws-url-pattern", "ws://${publicIp}:${publicPort}", "screen WebSocket URL pattern")
		connectPat  = flags.String("connect-url-pattern", "${publicIp}:${publicPort}", "URL pattern shown for remote WebDriverAgent")
		storageURL  = flags.String("storage-url", "http://localhost:7100/", "URL of the storage unit")
		secretFlag  = flags.String("secret", os.Getenv("SECRET"), "secret of the auth JSON Web Tokens (default $SECRET)")
		root        = flags.String("resources-root", ".", "repository root, for lib/units/ios-device/plugins/util/devices.json")
		silentFlag  = flags.Bool("silent", false, "expose devices by direct provider/serial link without registering them for everyone")
		startupMins = flags.Int("startup-timeout", 10, "minutes a device may take to become ready before it is started again")
	)
	flags.Var(&processors, "connect-processor", "processor ROUTER endpoint (tcp://host:port or srv+tcp://name); repeatable")
	flags.Var(&serials, "serial", "serve only these UDIDs; repeatable")
	flags.Var(&silentEmails, "silent-allowed-email", "email allowed to take a silent device; repeatable, empty allows everyone")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if len(processors) == 0 {
		return fmt.Errorf("-connect-processor is required")
	}
	secret := *secretFlag
	if secret == "" {
		return fmt.Errorf("-secret or SECRET is required: screen tokens are signed with it")
	}
	log := slog.New(slog.NewTextHandler(os.Stderr, nil)).With("provider", *name)
	keys := zmq.CurveKeys(os.Getenv("ZMQ_SECRET"))
	processor, err := srv.First(context.Background(), net.DefaultResolver, processors)
	if err != nil {
		return fmt.Errorf("unable to resolve the processor endpoint: %w", err)
	}
	if err := zmq.CheckEndpoint(processor, keys != nil); err != nil {
		return err
	}
	log.Info("devices will connect to processor", "endpoint", processor)

	tool := goios.Tool{Path: *goIOS}
	var ports []int
	for port := *minPort; port <= *maxPort; port++ {
		ports = append(ports, port)
	}
	var p *provider.IOSProvider
	cfg := agent.Config{
		Provider: *name, Endpoints: []string{processor}, Keys: keys, Log: log,
		HeartbeatInterval: time.Duration(*heartbeat) * time.Millisecond,
		GroupTimeout:      time.Duration(*groupTTL) * time.Second,
		OnBusy:            func(serial string, busy bool, email, reason string) { p.SetBusy(serial, busy, email, reason) },
		OnReady:           func(serial string) { p.Ready(serial) },
	}
	if *silentFlag {
		cfg.Overrides = func(string) *agent.Overrides {
			return &agent.Overrides{Silent: true, SilentAllowedEmail: silentEmails}
		}
	}
	icfg := agent.IOSConfig{
		Tool: tool, Usbmux: &usbmux.Dialer{Address: *usbmuxPath},
		WDA:    goios.WDA{BundleID: *bundleID, TestRunnerBundleID: *runnerID, XCTestConfig: *xctest},
		Secret: secret, URLPattern: *urlPattern, ConnectURLPattern: *connectPat, PublicIP: *publicIP,
		Storage:    &agent.Storage{URL: *storageURL},
		ModelsFile: filepath.Join(*root, "lib/units/ios-device/plugins/util/devices.json"),
	}
	opts := provider.IOSOptions{
		Name: *name, Log: log, List: tool.List, StartupTimeout: time.Duration(*startupMins) * time.Minute,
		Agent: func(ctx context.Context, udid string, ports []int) error {
			ic := icfg
			ic.Storage = &agent.Storage{URL: *storageURL, Serial: udid}
			return agent.RunIOS(ctx, cfg, ic, udid, ports)
		},
	}
	if len(serials) > 0 {
		opts.Filter = func(udid string) bool { return slices.Contains(serials, udid) }
	}
	p = provider.NewIOS(opts, provider.NewPoolOf(ports, agent.IOSPortsPerDevice))

	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()
	control, err := device.Dial(*name, provider.ControlSerial, []string{processor}, keys, log)
	if err != nil {
		return err
	}
	go p.ServeControl(ctx, control)
	p.Run(ctx)
	log.Info("stopped")
	return nil
}
