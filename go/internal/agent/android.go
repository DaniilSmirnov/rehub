// Package agent runs one device: its connection to the processor and its
// plugins (lib/units/device/index.ts for Android).
package agent

import (
	"context"
	"fmt"
	"log/slog"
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
	// Runs the device's plugins once it is registered, until ctx ends
	Plugins func(ctx context.Context, d *Device) error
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
}

// RunAndroid serves one Android device until ctx ends. It returns an error
// when the device cannot be registered or a plugin fails; the provider then
// starts it again.
func RunAndroid(ctx context.Context, cfg Config, serial string, ports []int) error {
	log := cfg.Log.With("serial", serial)
	client := &adb.Client{Addr: cfg.ADBAddr, Serial: serial}
	props, err := LoadProperties(ctx, client)
	if err != nil {
		return err
	}
	identity := Identity(serial, props, MarketName(ctx, client, props), LoadDisplay(ctx, client, props))
	log.Info("solved identity", "model", identity.GetModel(), "sdk", identity.GetSdk(),
		"display", fmt.Sprintf("%dx%d", identity.GetDisplay().GetWidth(), identity.GetDisplay().GetHeight()))

	transport, err := device.Dial(cfg.Provider, serial, cfg.Endpoints, cfg.Keys, log)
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
	group := device.NewGroup(serial, cfg.GroupTimeout, transport, log)
	transport.Router.On(&pb.ProbeMessage{}, func(string, proto.Message, []byte) {
		transport.Send(wire.Global, wire.MustPack(identity, ""))
	})
	if err := device.Register(ctx, transport, device.Introduction{
		Serial: serial, Provider: cfg.Provider, Status: device.StatusOf("device"),
	}, timeout); err != nil {
		return fmt.Errorf("registration for device %s failed: %w", serial, err)
	}
	defer func() {
		group.Leave("device_absent")
		device.Absent(transport, serial)
	}()

	interval := cfg.HeartbeatInterval
	if interval == 0 {
		interval = 10 * time.Second
	}
	go device.Heartbeat(ctx, transport, serial, interval)

	d := &Device{Serial: serial, Ports: ports, ADB: client, Props: props, Identity: identity, Transport: transport, Group: group, Log: log}
	pluginsDone := make(chan error, 1)
	if cfg.Plugins != nil {
		go func() { pluginsDone <- cfg.Plugins(ctx, d) }()
	}
	device.Ready(transport, serial)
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
