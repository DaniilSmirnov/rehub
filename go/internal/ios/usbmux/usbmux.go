// Package usbmux opens connections to ports of an iPhone through usbmuxd and
// forwards local ports to them (lib/units/ios-device/redirect-ports.ts).
package usbmux

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// DefaultAddress is usbmuxd's socket; USBMUXD_SOCKET_ADDRESS overrides it, as
// for libimobiledevice and go-ios ("host:port" or "UNIX:/path").
const DefaultAddress = "/var/run/usbmuxd"

// Dialer reaches usbmuxd.
type Dialer struct {
	// A socket path, or host:port; empty uses USBMUXD_SOCKET_ADDRESS or DefaultAddress
	Address string
	Timeout time.Duration
}

func (d *Dialer) dial(ctx context.Context) (net.Conn, error) {
	address := d.Address
	if address == "" {
		address = os.Getenv("USBMUXD_SOCKET_ADDRESS")
	}
	if address == "" {
		address = DefaultAddress
	}
	network := "unix"
	if rest, ok := strings.CutPrefix(address, "UNIX:"); ok {
		address = rest
	} else if !strings.HasPrefix(address, "/") {
		network = "tcp"
	}
	timeout := d.Timeout
	if timeout == 0 {
		timeout = 5 * time.Second
	}
	dialer := net.Dialer{Timeout: timeout}
	return dialer.DialContext(ctx, network, address)
}

const (
	version     = 1
	plistPacket = 8
)

func send(conn net.Conn, tag uint32, body map[string]any) error {
	payload := encodePlist(body)
	header := make([]byte, 16)
	binary.LittleEndian.PutUint32(header[0:], uint32(16+len(payload)))
	binary.LittleEndian.PutUint32(header[4:], version)
	binary.LittleEndian.PutUint32(header[8:], plistPacket)
	binary.LittleEndian.PutUint32(header[12:], tag)
	_, err := conn.Write(append(header, payload...))
	return err
}

func receive(conn net.Conn) (map[string]any, error) {
	header := make([]byte, 16)
	if _, err := io.ReadFull(conn, header); err != nil {
		return nil, err
	}
	length := binary.LittleEndian.Uint32(header)
	if length < 16 || length > 16<<20 {
		return nil, fmt.Errorf("usbmuxd: bad packet length %d", length)
	}
	payload := make([]byte, length-16)
	if _, err := io.ReadFull(conn, payload); err != nil {
		return nil, err
	}
	value, err := decodePlist(payload)
	if err != nil {
		return nil, err
	}
	dict, ok := value.(map[string]any)
	if !ok {
		return nil, errors.New("usbmuxd: answer is not a dictionary")
	}
	return dict, nil
}

func request(conn net.Conn, body map[string]any) (map[string]any, error) {
	body["ClientVersionString"] = "rehub-agent"
	body["ProgName"] = "rehub-agent"
	if err := send(conn, 1, body); err != nil {
		return nil, err
	}
	return receive(conn)
}

// Device is one attached device.
type Device struct {
	ID     int
	Serial string
}

// Devices lists the devices usbmuxd knows.
func (d *Dialer) Devices(ctx context.Context) ([]Device, error) {
	conn, err := d.dial(ctx)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(10 * time.Second))
	answer, err := request(conn, map[string]any{"MessageType": "ListDevices"})
	if err != nil {
		return nil, err
	}
	list, _ := answer["DeviceList"].([]any)
	var devices []Device
	for _, item := range list {
		entry, _ := item.(map[string]any)
		props, _ := entry["Properties"].(map[string]any)
		id, _ := props["DeviceID"].(int64)
		serial, _ := props["SerialNumber"].(string)
		if serial != "" {
			devices = append(devices, Device{ID: int(id), Serial: serial})
		}
	}
	return devices, nil
}

func sameUDID(a, b string) bool {
	norm := func(s string) string { return strings.ToLower(strings.ReplaceAll(s, "-", "")) }
	return norm(a) == norm(b)
}

// Find is the usbmuxd id of the device with this UDID.
func (d *Dialer) Find(ctx context.Context, udid string) (int, error) {
	devices, err := d.Devices(ctx)
	if err != nil {
		return 0, err
	}
	for _, dev := range devices {
		if sameUDID(dev.Serial, udid) {
			return dev.ID, nil
		}
	}
	return 0, fmt.Errorf("device %s is not attached to usbmuxd", udid)
}

// Connect opens a connection to port of the device.
func (d *Dialer) Connect(ctx context.Context, deviceID, port int) (net.Conn, error) {
	conn, err := d.dial(ctx)
	if err != nil {
		return nil, err
	}
	conn.SetDeadline(time.Now().Add(10 * time.Second))
	// The port goes in network byte order
	swapped := int64((port&0xff)<<8 | (port>>8)&0xff)
	answer, err := request(conn, map[string]any{"MessageType": "Connect", "DeviceID": int64(deviceID), "PortNumber": swapped})
	if err != nil {
		conn.Close()
		return nil, err
	}
	if number, _ := answer["Number"].(int64); number != 0 {
		conn.Close()
		return nil, fmt.Errorf("usbmuxd refused the connection to port %d (result %d)", port, number)
	}
	conn.SetDeadline(time.Time{})
	return conn, nil
}

// Forward relays connections to listenAddr to port of the device until ctx
// ends or stop is called. It returns once listening, with the address it
// listens on.
func (d *Dialer) Forward(ctx context.Context, listenAddr, udid string, port int, log *slog.Logger) (addr net.Addr, stop func(), err error) {
	deviceID, err := d.Find(ctx, udid)
	if err != nil {
		return nil, nil, err
	}
	listener, err := net.Listen("tcp", listenAddr)
	if err != nil {
		return nil, nil, err
	}
	var mu sync.Mutex
	conns := map[net.Conn]struct{}{}
	track := func(c net.Conn, add bool) {
		mu.Lock()
		defer mu.Unlock()
		if add {
			conns[c] = struct{}{}
		} else {
			delete(conns, c)
		}
	}
	ctx, cancel := context.WithCancel(ctx)
	go func() {
		for {
			local, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				track(local, true)
				defer func() { local.Close(); track(local, false) }()
				remote, err := d.Connect(ctx, deviceID, port)
				if err != nil {
					if log != nil {
						log.Debug("usbmuxd connection failed", "port", port, "err", err)
					}
					return
				}
				track(remote, true)
				defer func() { remote.Close(); track(remote, false) }()
				done := make(chan struct{}, 2)
				go func() { io.Copy(remote, local); done <- struct{}{} }()
				go func() { io.Copy(local, remote); done <- struct{}{} }()
				select {
				case <-done:
				case <-ctx.Done():
				}
			}()
		}
	}()
	stop = func() {
		cancel()
		listener.Close()
		mu.Lock()
		for c := range conns {
			c.Close()
		}
		mu.Unlock()
	}
	context.AfterFunc(ctx, stop)
	return listener.Addr(), stop, nil
}

// encodePlist writes an XML property list of dictionaries, arrays, strings,
// integers and booleans.
func encodePlist(body map[string]any) []byte {
	var b bytes.Buffer
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n" +
		`<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">` + "\n" +
		`<plist version="1.0">`)
	writeValue(&b, body)
	b.WriteString("</plist>\n")
	return b.Bytes()
}

func writeValue(b *bytes.Buffer, v any) {
	switch v := v.(type) {
	case map[string]any:
		b.WriteString("<dict>")
		for k, value := range v {
			b.WriteString("<key>")
			xml.EscapeText(b, []byte(k))
			b.WriteString("</key>")
			writeValue(b, value)
		}
		b.WriteString("</dict>")
	case []any:
		b.WriteString("<array>")
		for _, value := range v {
			writeValue(b, value)
		}
		b.WriteString("</array>")
	case string:
		b.WriteString("<string>")
		xml.EscapeText(b, []byte(v))
		b.WriteString("</string>")
	case int64:
		b.WriteString("<integer>" + strconv.FormatInt(v, 10) + "</integer>")
	case int:
		b.WriteString("<integer>" + strconv.Itoa(v) + "</integer>")
	case bool:
		if v {
			b.WriteString("<true/>")
		} else {
			b.WriteString("<false/>")
		}
	}
}

// decodePlist reads an XML property list: dict, array, string, integer, real,
// true, false and data.
func decodePlist(data []byte) (any, error) {
	decoder := xml.NewDecoder(bytes.NewReader(data))
	decoder.Strict = false
	for {
		token, err := decoder.Token()
		if err != nil {
			return nil, err
		}
		if start, ok := token.(xml.StartElement); ok && start.Name.Local != "plist" {
			return readValue(decoder, start)
		}
	}
}

func readValue(d *xml.Decoder, start xml.StartElement) (any, error) {
	switch start.Name.Local {
	case "dict":
		dict := map[string]any{}
		var key string
		for {
			token, err := d.Token()
			if err != nil {
				return nil, err
			}
			switch t := token.(type) {
			case xml.StartElement:
				if t.Name.Local == "key" {
					var s string
					if err := d.DecodeElement(&s, &t); err != nil {
						return nil, err
					}
					key = s
					continue
				}
				value, err := readValue(d, t)
				if err != nil {
					return nil, err
				}
				dict[key] = value
			case xml.EndElement:
				return dict, nil
			}
		}
	case "array":
		var list []any
		for {
			token, err := d.Token()
			if err != nil {
				return nil, err
			}
			switch t := token.(type) {
			case xml.StartElement:
				value, err := readValue(d, t)
				if err != nil {
					return nil, err
				}
				list = append(list, value)
			case xml.EndElement:
				return list, nil
			}
		}
	case "true", "false":
		if err := d.Skip(); err != nil {
			return nil, err
		}
		return start.Name.Local == "true", nil
	}
	var text string
	if err := d.DecodeElement(&text, &start); err != nil {
		return nil, err
	}
	text = strings.TrimSpace(text)
	switch start.Name.Local {
	case "integer":
		return strconv.ParseInt(text, 10, 64)
	case "real":
		return strconv.ParseFloat(text, 64)
	}
	return text, nil
}
