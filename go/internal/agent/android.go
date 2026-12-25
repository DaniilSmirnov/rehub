// Package agent runs one device: its connection to the processor and its
// plugins (lib/units/device/index.ts for Android).
package agent

import (
	"bufio"
	"context"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"github.com/DaniilSmirnov/rehub/go/internal/zmq"
	"google.golang.org/protobuf/proto"
)

// Config is what every Android agent of a provider shares.
type Config struct {
	Provider          string
	ADBAddr           string
	Endpoints         []string
	Keys              *zmq.Keys
	HeartbeatInterval time.Duration
	GroupTimeout      time.Duration
	// How long the processor may take to confirm the introduction
	RegisterTimeout time.Duration
	Log             *slog.Logger
	// Makes the plugins of one device run
	Plugins func(serial string) []Plugin
	// Told when a user takes the device and when it is released, so that the
	// provider leaves a device in use alone (the Node worker's device-state)
	OnBusy func(serial string, busy bool, email, reason string)
	// How long a device may take to finish booting; 0 means 60 s
	BootTimeout time.Duration
	// Told once the device is registered and serving
	OnReady func(serial string)
	// Settings of one device, given by the provider API; nil for none
	Overrides func(serial string) *Overrides
	// Connects a device to the processor; nil dials Endpoints
	Dial func(serial string, log *slog.Logger) (*device.Transport, error)
}

func (c Config) dial(serial string, log *slog.Logger) (*device.Transport, error) {
	if c.Dial != nil {
		return c.Dial(serial, log)
	}
	return device.Dial(c.Provider, serial, c.Endpoints, c.Keys, log)
}

// Overrides are the per-device settings of a device connected through the
// provider API (remote-devices/manager.ts DeviceForkOverrides).
type Overrides struct {
	Silent bool
	// Users allowed to take a silent device; empty allows everyone
	SilentAllowedEmail []string
	// Inactivity timeout of the device's lease; 0 keeps the provider's
	GroupTimeout time.Duration
	// Shown for adb connect instead of the pattern; literal, never a template
	ConnectURL string
	// Origin group the device is placed into
	GroupID    string
	HideHeader bool
}

// Plugin is one feature of a device (a Node device plugin).
type Plugin interface {
	// Prepare runs before the device registers; it may fill in the identity
	Prepare(ctx context.Context, d *Device) error
	// Run serves the feature until ctx ends; an error restarts the device
	Run(ctx context.Context, d *Device) error
}

// Device is a registered device, as plugins see it.
type Device struct {
	Serial    string
	Ports     []int
	ADB       *adb.Client
	Props     map[string]string
	Identity  *pb.DeviceIdentityMessage
	Transport *device.Transport
	Group     *device.Group
	Log       *slog.Logger
	Overrides Overrides

	mu       sync.Mutex
	rotation []func(int)
}

// OnRotation registers a listener for rotation changes the device reports.
func (d *Device) OnRotation(fn func(int)) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.rotation = append(d.rotation, fn)
}

// registered tells whether the device has its transport yet; events of the
// device before that have nowhere to go.
func (d *Device) registered() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.Transport != nil
}

func (d *Device) rotated(rotation int) {
	d.mu.Lock()
	listeners := append([]func(int){}, d.rotation...)
	d.mu.Unlock()
	for _, fn := range listeners {
		fn(rotation)
	}
}

// RunAndroid serves one Android device until ctx ends. It returns an error
// when the device cannot be registered or a plugin fails; the provider then
// starts it again.
func RunAndroid(ctx context.Context, cfg Config, serial string, ports []int) error {
	log := cfg.Log.With("serial", serial)
	client := &adb.Client{Addr: cfg.ADBAddr, Serial: serial}
	if err := WaitBootComplete(ctx, client, cfg.BootTimeout, log); err != nil {
		return err
	}
	props, err := LoadProperties(ctx, client)
	if err != nil {
		return err
	}
	identity := Identity(serial, props, MarketName(ctx, client, props), LoadDisplay(ctx, client, props))
	log.Info("solved identity", "model", identity.GetModel(), "sdk", identity.GetSdk(),
		"display", fmt.Sprintf("%dx%d", identity.GetDisplay().GetWidth(), identity.GetDisplay().GetHeight()))

	var over Overrides
	if cfg.Overrides != nil {
		if o := cfg.Overrides(serial); o != nil {
			over = *o
		}
	}
	d := &Device{Serial: serial, Ports: ports, ADB: client, Props: props, Identity: identity, Log: log, Overrides: over}
	var plugins []Plugin
	if cfg.Plugins != nil {
		plugins = cfg.Plugins(serial)
	}
	for _, p := range plugins {
		if err := p.Prepare(ctx, d); err != nil {
			return err
		}
	}

	transport, err := cfg.dial(serial, log)
	if err != nil {
		return fmt.Errorf("unable to connect to the processor: %w", err)
	}
	defer transport.Close()

	timeout := cfg.RegisterTimeout
	if timeout == 0 {
		timeout = 15 * time.Second
	}
	// Plugins register their handlers once the device is known; the group
	// must already answer then
	groupTimeout := cfg.GroupTimeout
	if over.GroupTimeout != 0 {
		groupTimeout = over.GroupTimeout
	}
	var silent *device.Silent
	if over.Silent {
		silent = transport.EnableSilent(device.SilentOptions{
			Provider: cfg.Provider, Serial: serial, AllowedEmails: over.SilentAllowedEmail,
			Timeout: groupTimeout, HideHeader: over.HideHeader,
		})
	}
	group := device.NewGroup(serial, groupTimeout, transport, log)
	if cfg.OnBusy != nil {
		group.OnJoin(func(e device.JoinEvent) { cfg.OnBusy(serial, true, e.Owner.Email, "") })
		group.OnLeave(func(_ device.Owner, reason string) { cfg.OnBusy(serial, false, "", reason) })
		defer cfg.OnBusy(serial, false, "", "device_absent")
	}
	transport.Router.On(&pb.ProbeMessage{}, func(string, proto.Message, []byte) {
		transport.Send(wire.Global, wire.MustPack(identity, ""))
	})
	if err := device.Register(ctx, transport, device.Introduction{
		Serial: serial, Provider: cfg.Provider, Status: device.StatusOf("device"),
		Silent: over.Silent, GroupID: over.GroupID,
	}, timeout); err != nil {
		return fmt.Errorf("registration for device %s failed: %w", serial, err)
	}
	defer func() {
		if silent != nil {
			silent.Close()
		} else {
			group.Leave("device_absent")
		}
		device.Absent(transport, serial)
	}()

	interval := cfg.HeartbeatInterval
	if interval == 0 {
		interval = 10 * time.Second
	}
	go device.Heartbeat(ctx, transport, serial, interval)

	d.mu.Lock()
	d.Transport, d.Group = transport, group
	d.mu.Unlock()
	pluginsDone := make(chan error, len(plugins))
	for _, p := range plugins {
		go func() { pluginsDone <- p.Run(ctx, d) }()
	}
	device.Ready(transport, serial)
	if cfg.OnReady != nil {
		cfg.OnReady(serial)
	}
	log.Info("fully operational")

	select {
	case <-ctx.Done():
		return nil
	case err := <-pluginsDone:
		if ctx.Err() != nil {
			return nil
		}
		return err
	}
}

// WaitBootComplete waits for sys.boot_completed (adbkit waitBootComplete).
func WaitBootComplete(ctx context.Context, client *adb.Client, timeout time.Duration, log *slog.Logger) error {
	if timeout == 0 {
		timeout = 60 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	conn, err := client.Shell(ctx, "while getprop sys.boot_completed 2>/dev/null; do sleep 1; done")
	if err != nil {
		return err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	notify := time.AfterFunc(time.Second, func() { log.Info("waiting for boot to complete") })
	defer notify.Stop()
	scanner := bufio.NewScanner(conn)
	for scanner.Scan() {
		if strings.TrimSpace(scanner.Text()) == "1" {
			return nil
		}
	}
	if ctx.Err() != nil {
		return fmt.Errorf("boot did not complete in %s", timeout)
	}
	return fmt.Errorf("boot did not complete: %v", scanner.Err())
}
