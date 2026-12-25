package adb

import (
	"context"
	"fmt"
	"io"
	"net"
	"strconv"
	"testing"
)

// fakeServer answers like an adb server: services maps a service request to
// the bytes the device sends back; a missing service is answered with FAIL.
func fakeServer(t *testing.T, serial string, services map[string]string) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				if req := readReq(conn); req != "host:transport:"+serial {
					fmt.Fprintf(conn, "FAIL%04x%s", len("device not found"), "device not found")
					return
				}
				conn.Write([]byte("OKAY"))
				req := readReq(conn)
				reply, ok := services[req]
				if !ok {
					fmt.Fprintf(conn, "FAIL%04x%s", len("closed"), "closed")
					return
				}
				conn.Write([]byte("OKAY" + reply))
			}()
		}
	}()
	return listener.Addr().String()
}

func readReq(r io.Reader) string {
	length := make([]byte, 4)
	if _, err := io.ReadFull(r, length); err != nil {
		return ""
	}
	n, _ := strconv.ParseUint(string(length), 16, 32)
	body := make([]byte, n)
	io.ReadFull(r, body)
	return string(body)
}

func TestShellAndFail(t *testing.T) {
	addr := fakeServer(t, "abc", map[string]string{"shell:echo hi": "hi\n"})
	client := &Client{Addr: addr, Serial: "abc"}
	out, err := client.ShellOutput(context.Background(), "echo hi")
	if err != nil || string(out) != "hi\n" {
		t.Fatalf("got %q, %v", out, err)
	}
	_, err = client.OpenLocal(context.Background(), "localabstract:nothing")
	if adbErr, ok := err.(*Error); !ok || adbErr.Message != "closed" {
		t.Fatalf("expected FAIL closed, got %v", err)
	}
	other := &Client{Addr: addr, Serial: "zzz"}
	if _, err := other.Shell(context.Background(), "echo hi"); err == nil {
		t.Fatal("unknown device accepted")
	}
}

func TestCommandQuoting(t *testing.T) {
	if got := Command("kill", "-15", "1234"); got != "kill -15 1234" {
		t.Fatal(got)
	}
	if got := Command("echo", "it's here"); got != `echo 'it'"'"'s here'` {
		t.Fatal(got)
	}
}
