package adb

import (
	"context"
	"net"
	"strings"
	"time"
)

// Device is one entry of the adb server's device list.
type Device struct {
	Serial string
	// device, offline, unauthorized, recovery, bootloader…
	State string
}

// Track follows the adb server's device list (host:track-devices): onList gets
// the whole list each time it changes. It reconnects until ctx ends; onList
// gets nil while the server is unreachable.
func Track(ctx context.Context, addr string, onList func([]Device), onError func(error)) {
	delay := 500 * time.Millisecond
	for ctx.Err() == nil {
		err := trackOnce(ctx, addr, onList, func() { delay = 500 * time.Millisecond })
		if ctx.Err() != nil {
			return
		}
		onError(err)
		onList(nil)
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
		if delay < 5*time.Second {
			delay *= 2
		}
	}
}

func trackOnce(ctx context.Context, addr string, onList func([]Device), connected func()) error {
	dialer := net.Dialer{Timeout: 5 * time.Second}
	conn, err := dialer.DialContext(ctx, "tcp", addr)
	if err != nil {
		return err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	if err := request(conn, "host:track-devices"); err != nil {
		return err
	}
	connected()
	for {
		message, err := readMessage(conn)
		if err != nil {
			return err
		}
		onList(ParseDevices(message))
	}
}

// ParseDevices reads "serial\tstate" lines.
func ParseDevices(list string) []Device {
	devices := []Device{}
	for _, line := range strings.Split(list, "\n") {
		serial, state, ok := strings.Cut(strings.TrimSpace(line), "\t")
		if ok && serial != "" {
			devices = append(devices, Device{Serial: serial, State: strings.TrimSpace(state)})
		}
	}
	return devices
}
