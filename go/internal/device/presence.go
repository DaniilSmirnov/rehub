package device

import (
	"context"
	"crypto/sha1"
	"encoding/base64"
	"errors"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"google.golang.org/protobuf/proto"
)

// Channel identifies the device to the client side. It stays the same across
// restarts (base-device/plugins/solo.ts).
func Channel(serial string) string {
	sum := sha1.Sum([]byte(serial))
	return base64.StdEncoding.EncodeToString(sum[:])
}

// Heartbeat sends DeviceHeartbeatMessage every interval until ctx ends.
func Heartbeat(ctx context.Context, t *Transport, serial string, interval time.Duration) {
	payload := wire.MustPack(&pb.DeviceHeartbeatMessage{Serial: proto.String(serial)}, "")
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			t.Send(wire.Global, payload)
		}
	}
}

// Ready tells the client side the device is usable (solo.poke).
func Ready(t *Transport, serial string) {
	t.Send(wire.Global, wire.MustPack(&pb.DeviceReadyMessage{Serial: proto.String(serial), Channel: proto.String(Channel(serial))}, ""))
}

// Introduction is what a device announces when it starts.
type Introduction struct {
	Serial   string
	Provider string
	Status   pb.DeviceStatus
	// "Emulator", "VNC"…; empty for an Android device
	DeviceType string
	Silent     bool
	GroupID    string
	// An iOS device introduces itself with DeviceIosIntroductionMessage
	IOS bool
}

// ErrRegistration means the processor did not confirm the introduction.
var ErrRegistration = errors.New("registration failed")

// Register introduces the device and waits for the processor to confirm it
// (DeviceRegisteredMessage), as every Node worker does before its plugins start.
func Register(ctx context.Context, t *Transport, intro Introduction, timeout time.Duration) error {
	registered := make(chan struct{}, 1)
	t.Router.On(&pb.DeviceRegisteredMessage{}, func(string, proto.Message, []byte) {
		select {
		case registered <- struct{}{}:
		default:
		}
	})
	if intro.IOS {
		t.Send(wire.Global, wire.MustPack(&pb.DeviceIosIntroductionMessage{
			Serial: proto.String(intro.Serial), Status: intro.Status.Enum(),
			Provider: &pb.ProviderIosMessage{Channel: proto.String(Channel(intro.Serial)), Name: proto.String(intro.Provider)},
		}, ""))
		return awaitRegistered(ctx, registered, timeout)
	}
	message := &pb.DeviceIntroductionMessage{
		Serial:   proto.String(intro.Serial),
		Status:   intro.Status.Enum(),
		Provider: &pb.ProviderMessage{Channel: proto.String(Channel(intro.Serial)), Name: proto.String(intro.Provider)},
	}
	if intro.DeviceType != "" {
		message.DeviceType = proto.String(intro.DeviceType)
	}
	if intro.Silent {
		message.Silent = proto.Bool(true)
	}
	if intro.GroupID != "" {
		message.GroupId = proto.String(intro.GroupID)
	}
	t.Send(wire.Global, wire.MustPack(message, ""))
	return awaitRegistered(ctx, registered, timeout)
}

func awaitRegistered(ctx context.Context, registered <-chan struct{}, timeout time.Duration) error {
	select {
	case <-registered:
		return nil
	case <-time.After(timeout):
		return ErrRegistration
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Absent tells the processor the device is gone; sent when the agent stops.
func Absent(t *Transport, serial string) {
	t.Send(wire.Global, wire.MustPack(&pb.DeviceAbsentMessage{
		Serial:            proto.String(serial),
		PresenceChangedAt: proto.Float64(float64(time.Now().UnixMilli())),
	}, ""))
}

// StatusOf maps an adb device state to the status the processor stores
// (wireutil.toDeviceStatus); an emulator counts as a device.
func StatusOf(adbState string) pb.DeviceStatus {
	switch adbState {
	case "device", "emulator":
		return pb.DeviceStatus_ONLINE
	case "unauthorized":
		return pb.DeviceStatus_UNAUTHORIZED
	default:
		return pb.DeviceStatus_OFFLINE
	}
}
