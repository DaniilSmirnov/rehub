// rehub-agent is the Go provider: it serves every Android device of an adb
// server from one process, speaking the same protocol as `stf provider` and
// its device workers. See doc/go-agent.md for what it does so far.
package main

import (
	"context"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/agent"
	"github.com/DaniilSmirnov/rehub/go/internal/provider"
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
	flags := flag.NewFlagSet("rehub-agent", flag.ContinueOnError)
	var processors, serials list
	hostname, _ := os.Hostname()
	var (
		name        = flags.String("name", hostname, "name of the provider")
		adbHost     = flags.String("adb-host", "127.0.0.1", "adb server host")
		adbPort     = flags.Int("adb-port", 5037, "adb server port")
		allowRemote = flags.Bool("allow-remote", false, "serve devices connected over TCP (host:port serials)")
		minPort     = flags.Int("min-port", 7400, "lowest port to give devices")
		maxPort     = flags.Int("max-port", 7700, "highest port to give devices")
		heartbeat   = flags.Int("heartbeat-interval", 10000, "heartbeat interval in milliseconds")
		groupTTL    = flags.Int("group-timeout", 900, "seconds of inactivity before a device is released")
		publicIP    = flags.String("public-ip", "localhost", "address clients reach the device ports at")
		urlPattern  = flags.String("screen-ws-url-pattern", "ws://${publicIp}:${publicPort}", "screen WebSocket URL pattern")
		quality     = flags.Int("screen-jpeg-quality", 80, "JPEG quality of the screen")
		frameRate   = flags.Float64("screen-frame-rate", 20, "screen frames a second; 0 is unlimited")
		grabber     = flags.String("screen-grabber", "minicap-bin", "minicap-bin or minicap-apk")
		needScrcpy  = flags.Bool("need-scrcpy", false, "stream the screen as H.264 with scrcpy, falling back to minicap")
		secretFlag  = flags.String("secret", os.Getenv("SECRET"), "secret of the auth JSON Web Tokens (default $SECRET)")
		root        = flags.String("resources-root", ".", "directory holding vendor/scrcpy and node_modules/@devicefarmer/minicap-prebuilt")
	)
	flags.Var(&processors, "connect-processor", "processor ROUTER endpoint (tcp://host:port); repeatable")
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
	for _, endpoint := range processors {
		if strings.HasPrefix(endpoint, "srv+") {
			return fmt.Errorf("SRV endpoints are not supported yet: %s", endpoint)
		}
		if err := zmq.CheckEndpoint(endpoint, keys != nil); err != nil {
			return err
		}
	}

	secret := *secretFlag
	if secret == "" {
		return fmt.Errorf("-secret or SECRET is required: screen tokens are signed with it")
	}
	screenCfg := agent.ScreenConfig{
		Secret: secret, URLPattern: *urlPattern, PublicIP: *publicIP,
		Quality: *quality, FrameRate: *frameRate, Grabber: *grabber, BitRate: 8_000_000,
		Resources: agent.Resources{Root: *root, Scrcpy: *needScrcpy},
	}

	var ports []int
	for p := *minPort; p <= *maxPort; p++ {
		ports = append(ports, p)
	}
	cfg := agent.Config{
		Provider:          *name,
		ADBAddr:           net.JoinHostPort(*adbHost, strconv.Itoa(*adbPort)),
		Endpoints:         processors,
		Keys:              keys,
		HeartbeatInterval: time.Duration(*heartbeat) * time.Millisecond,
		GroupTimeout:      time.Duration(*groupTTL) * time.Second,
		Log:               log,
		Plugins: func() []agent.Plugin {
			return []agent.Plugin{&agent.Screen{Config: screenCfg, Provider: *name}}
		},
	}
	p := provider.New(provider.Options{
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
	p.Run(ctx)
	log.Info("stopped")
	return nil
}
