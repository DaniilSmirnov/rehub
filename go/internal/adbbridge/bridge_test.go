package adbbridge

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/binary"
	"io"
	"log/slog"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/adb/adbtest"
)

var testKey, _ = rsa.GenerateKey(rand.Reader, 2048)

func pubText(k *rsa.PrivateKey) string {
	return base64.StdEncoding.EncodeToString(EncodeStruct(&k.PublicKey)) + " user@host"
}

type client struct {
	t    *testing.T
	conn net.Conn
}

func (c *client) send(cmd, a0, a1 uint32, data []byte) {
	c.conn.Write(Assemble(cmd, a0, a1, data))
}

func (c *client) expect(cmd uint32) *Packet {
	c.t.Helper()
	c.conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	p, err := ReadPacket(c.conn)
	if err != nil {
		c.t.Fatal(err)
	}
	if p.Command != cmd {
		c.t.Fatalf("got %08x (%q), want %08x", p.Command, p.Data, cmd)
	}
	return p
}

func dial(t *testing.T, s *Server, known bool) *client {
	t.Helper()
	conn, err := net.Dial("tcp", s.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	c := &client{t: t, conn: conn}
	c.send(ACnxn, 0x01000001, 256*1024, []byte("host::\x00"))
	token := c.expect(AAuth).Data
	sig, _ := rsa.SignPKCS1v15(rand.Reader, testKey, crypto.SHA1, token)
	c.send(AAuth, authSignature, 0, sig)
	if !known {
		c.expect(AAuth)
		c.send(AAuth, authRSAPublicKey, 0, append([]byte(pubText(testKey)), 0))
	}
	banner := c.expect(ACnxn)
	if !strings.HasPrefix(string(banner.Data), "device::ro.product.name=x;") || banner.Arg1 != 0xffff {
		t.Fatalf("banner %q payload %d", banner.Data, banner.Arg1)
	}
	return c
}

func TestKeyRoundTrip(t *testing.T) {
	key, err := ParsePublicKey(pubText(testKey))
	if err != nil {
		t.Fatal(err)
	}
	if key.Key.N.Cmp(testKey.N) != 0 || key.Key.E != 65537 || key.Comment != "user@host" {
		t.Fatal("key differs")
	}
	if key.Encode() != pubText(testKey) || len(strings.Split(key.Fingerprint, ":")) != 16 {
		t.Fatal(key.Encode(), key.Fingerprint)
	}
}

func TestBridge(t *testing.T) {
	device, err := adbtest.Start("dev")
	if err != nil {
		t.Fatal(err)
	}
	defer device.Close()
	device.Shell = func(command string) (string, bool) { return "out of " + command, true }

	minirev := make(chan net.Conn, 1)
	var authed []string
	known := []*PublicKey{}
	s, err := Listen("127.0.0.1:0", Options{
		ADB:    &adb.Client{Addr: device.Addr, Serial: "dev"},
		Banner: "device::ro.product.name=x;ro.product.model=y;ro.product.device=z;",
		Auth: func(k *PublicKey) error {
			authed = append(authed, k.Fingerprint)
			known = append(known, k)
			return nil
		},
		KnownKeys: func() []*PublicKey { return known },
		Minirev: func(context.Context) (net.Conn, error) {
			host, dev := net.Pipe()
			minirev <- dev
			return host, nil
		},
		Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	c := dial(t, s, false)
	if len(authed) != 1 {
		t.Fatal("key not checked")
	}
	c.send(AOpen, 1, 0, []byte("shell:id\x00"))
	ok := c.expect(AOkay)
	if ok.Arg1 != 1 || ok.Arg0 == 0 {
		t.Fatal(ok)
	}
	w := c.expect(AWrte)
	if string(w.Data) != "out of id" {
		t.Fatalf("%q", w.Data)
	}
	c.send(AOkay, 1, ok.Arg0, nil)
	if p := c.expect(AClse); p.Arg0 != ok.Arg0 {
		t.Fatal(p)
	}

	// The key is now known: a signature alone connects
	c2 := dial(t, s, true)

	// adb reverse goes to minirev, never to the adb server
	c2.send(AOpen, 7, 0, []byte("reverse:forward:tcp:8080;tcp:9090\x00"))
	dev := <-minirev
	header := make([]byte, 4)
	io.ReadFull(dev, header)
	if binary.LittleEndian.Uint16(header[2:]) != 8080 {
		t.Fatal(header)
	}
	c2.expect(AOkay)
	if p := c2.expect(AWrte); string(p.Data) != "OKAY" {
		t.Fatalf("%q", p.Data)
	}
	c2.expect(AClse)

	// An app connects to tcp:8080 on the device
	go dev.Write([]byte{5, 0, 5, 0, 'h', 'e', 'l', 'l', 'o'})
	open := c2.expect(AOpen)
	if string(open.Data) != "tcp:9090\x00" || open.Arg1 != 0 {
		t.Fatalf("%q", open.Data)
	}
	c2.send(AOkay, 77, open.Arg0, nil)
	if p := c2.expect(AWrte); string(p.Data) != "hello" || p.Arg1 != 77 {
		t.Fatalf("%q", p.Data)
	}
	c2.send(AWrte, 77, open.Arg0, []byte("world"))
	frame := make([]byte, 9)
	io.ReadFull(dev, frame)
	if binary.LittleEndian.Uint16(frame) != 5 || string(frame[4:]) != "world" {
		t.Fatalf("%q", frame)
	}
	c2.expect(AOkay)

	c2.send(AOpen, 8, 0, []byte("reverse:list-forward\x00"))
	c2.expect(AOkay)
	if p := c2.expect(AWrte); string(p.Data) != "001c(reverse) tcp:8080 tcp:9090\n" {
		t.Fatalf("%q", p.Data)
	}
	c2.expect(AClse)

	c2.send(AOpen, 9, 0, []byte("reverse:forward:localabstract:x;tcp:1\x00"))
	c2.expect(AOkay)
	if p := c2.expect(AWrte); !strings.HasPrefix(string(p.Data), "FAIL") {
		t.Fatalf("%q", p.Data)
	}
}

func TestUnauthorizedOpenCloses(t *testing.T) {
	s, err := Listen("127.0.0.1:0", Options{Log: slog.New(slog.NewTextHandler(io.Discard, nil))})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	conn, _ := net.Dial("tcp", s.Addr().String())
	defer conn.Close()
	conn.Write(Assemble(AOpen, 1, 0, []byte("shell:id\x00")))
	conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := ReadPacket(conn); err == nil {
		t.Fatal("an unauthorized client got an answer")
	}
}
