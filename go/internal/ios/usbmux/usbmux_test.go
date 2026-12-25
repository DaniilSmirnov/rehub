package usbmux

import (
	"context"
	"io"
	"net"
	"path/filepath"
	"strconv"
	"testing"
)

// fakeMuxd answers ListDevices and Connect like usbmuxd; a connection then
// echoes what it reads after the device port.
func fakeMuxd(t *testing.T) string {
	path := filepath.Join(t.TempDir(), "usbmuxd")
	l, err := net.Listen("unix", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	go func() {
		for {
			conn, err := l.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				req, err := receive(conn)
				if err != nil {
					return
				}
				switch req["MessageType"] {
				case "ListDevices":
					send(conn, 1, map[string]any{"DeviceList": []any{map[string]any{
						"DeviceID": int64(7), "Properties": map[string]any{"DeviceID": int64(7), "SerialNumber": "00008030001A"},
					}}})
				case "Connect":
					port := req["PortNumber"].(int64)
					port = (port&0xff)<<8 | (port>>8)&0xff
					send(conn, 1, map[string]any{"MessageType": "Result", "Number": int64(0)})
					buf := make([]byte, 5)
					io.ReadFull(conn, buf)
					conn.Write([]byte(strconv.FormatInt(port, 10) + ":" + string(buf)))
				}
			}()
		}
	}()
	return path
}

func TestPlist(t *testing.T) {
	v, err := decodePlist([]byte(`<?xml version="1.0"?><plist version="1.0"><dict><key>L</key><array><dict><key>N</key><integer>7</integer>` +
		`<key>P</key><dict><key>S</key><string>a&amp;b</string><key>X</key><true/><key>R</key><real>1.5</real></dict></dict></array></dict></plist>`))
	if err != nil {
		t.Fatal(err)
	}
	entry := v.(map[string]any)["L"].([]any)[0].(map[string]any)
	props := entry["P"].(map[string]any)
	if props["S"] != "a&b" || props["X"] != true || props["R"] != 1.5 || entry["N"] != int64(7) {
		t.Fatal(v)
	}
	if !sameUDID("00008030-001A", "00008030001a") {
		t.Fatal("udid")
	}
}

func TestForward(t *testing.T) {
	d := &Dialer{Address: fakeMuxd(t)}
	id, err := d.Find(context.Background(), "00008030-001A")
	if err != nil || id != 7 {
		t.Fatal(id, err)
	}
	addr, stop, err := d.Forward(context.Background(), "127.0.0.1:0", "00008030-001A", 8100, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer stop()
	conn, err := net.Dial("tcp", addr.String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.Write([]byte("hello"))
	got, _ := io.ReadAll(conn)
	if string(got) != "8100:hello" {
		t.Fatalf("%q", got)
	}
}
