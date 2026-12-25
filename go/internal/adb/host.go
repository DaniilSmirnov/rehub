package adb

import (
	"context"
	"fmt"
	"io"
	"net"
	"regexp"
	"strings"
	"time"
)

// Host sends a host request that answers with one message, such as
// host:devices or host:connect:<serial>, and returns that message.
func Host(ctx context.Context, addr, req string) (string, error) {
	dialer := net.Dialer{Timeout: 5 * time.Second}
	conn, err := dialer.DialContext(ctx, "tcp", addr)
	if err != nil {
		return "", err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	if err := request(conn, req); err != nil {
		return "", err
	}
	return readMessage(conn)
}

// Devices lists the devices of the adb server once.
func Devices(ctx context.Context, addr string) ([]Device, error) {
	list, err := Host(ctx, addr, "host:devices")
	if err != nil {
		return nil, err
	}
	return ParseDevices(list), nil
}

// Serial is the serial adb gives a device connected over TCP.
func Serial(host string, port int) string {
	host = strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
	if strings.Contains(host, ":") {
		return fmt.Sprintf("[%s]:%d", host, port)
	}
	return fmt.Sprintf("%s:%d", host, port)
}

var connected = regexp.MustCompile(`(?i)^(already )?connected to `)

// Connect is `adb connect serial`. adb answers OKAY with a readable message
// even when it fails, so success is decided by the text.
func Connect(ctx context.Context, addr, serial string) error {
	reply, err := Host(ctx, addr, "host:connect:"+serial)
	if err != nil {
		return err
	}
	if !connected.MatchString(strings.TrimSpace(reply)) {
		if reply = strings.TrimSpace(reply); reply == "" {
			reply = "unable to connect to " + serial
		}
		return &Error{Message: reply}
	}
	return nil
}

var unknownDevice = regexp.MustCompile(`(?i)no such device|not found`)

// Disconnect is `adb disconnect serial`; an unknown device is not an error.
func Disconnect(ctx context.Context, addr, serial string) error {
	_, err := Host(ctx, addr, "host:disconnect:"+serial)
	if err != nil && unknownDevice.MatchString(err.Error()) {
		return nil
	}
	return err
}

// RestartUSB restarts adbd on the device (`adb -s serial usb`): the device
// enumerates again. Unlike host-serial:<serial>:reconnect it does not leave a
// stale entry in the server that only `adb kill-server` clears.
func (c *Client) RestartUSB(ctx context.Context) (bool, error) {
	conn, err := c.Open(ctx, "usb:")
	if err != nil {
		return false, err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	out, _ := io.ReadAll(conn)
	return strings.Contains(strings.ToLower(string(out)), "restarting in usb mode"), nil
}
