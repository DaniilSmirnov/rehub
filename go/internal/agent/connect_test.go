package agent

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"io"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/adb/adbtest"
	"github.com/DaniilSmirnov/rehub/go/internal/adbbridge"
	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
)

func freePort(t *testing.T) int {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

func TestConnectPlugin(t *testing.T) {
	root := t.TempDir()
	os.MkdirAll(filepath.Join(root, "vendor/minirev/arm64-v8a"), 0o755)
	os.WriteFile(filepath.Join(root, "vendor/minirev/arm64-v8a/minirev"), []byte("bin"), 0o755)

	server, err := adbtest.Start("c1")
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	server.Shell = func(c string) (string, bool) { return "", true }
	server.KeepOpen = func(c string) bool { return strings.Contains(c, "exec /data/local/tmp/minirev") }
	server.Local = func(address string, conn net.Conn) bool { return false }

	h := &hub{in: make(chan [][]byte, 16)}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	transport := device.NewTransport(h, h.in, log)
	port := freePort(t)
	d := &Device{
		Serial: "c1", Ports: []int{0, port}, ADB: &adb.Client{Addr: server.Addr, Serial: "c1"},
		Props:    map[string]string{"ro.build.version.sdk": "34", "ro.product.cpu.abilist": "arm64-v8a", "ro.product.name": "x"},
		Identity: &pb.DeviceIdentityMessage{Model: proto.String("Pixel 7")},
		Log:      log,
	}
	c := &Connect{Root: root, URLPattern: "${publicIp}:${publicPort}", PublicIP: "dev.example", Host: "127.0.0.1"}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := c.Prepare(ctx, d); err != nil {
		t.Fatal(err)
	}
	if f, ok := server.File("/data/local/tmp/minirev"); !ok || string(f.Data) != "bin" {
		t.Fatal("minirev not pushed")
	}
	d.Transport, d.Group = transport, device.NewGroup("c1", time.Minute, transport, log)
	go c.Run(ctx, d)

	key, _ := rsa.GenerateKey(rand.Reader, 2048)
	pub := base64.StdEncoding.EncodeToString(adbbridge.EncodeStruct(&key.PublicKey)) + " me@laptop"
	parsed, _ := adbbridge.ParsePublicKey(pub)
	d.Group.Join(device.Owner{Email: "a@b.c", Name: "A", Group: "g"}, time.Minute, "", []string{parsed.Fingerprint}, nil)

	h.command(t, "ch1", &pb.ConnectStartMessage{})
	reply := h.await(t, done("ch1", true)).message.(*pb.TransactionDoneMessage)
	if want := "dev.example:" + strconv.Itoa(port); reply.GetData() != want {
		t.Fatalf("url %q", reply.GetData())
	}
	h.await(t, func(s sent) bool { _, ok := s.message.(*pb.ConnectStartedMessage); return ok })

	conn, err := net.Dial("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(5 * time.Second))
	read := func(cmd uint32) *adbbridge.Packet {
		p, err := adbbridge.ReadPacket(conn)
		if err != nil || p.Command != cmd {
			t.Fatalf("%v %v", p, err)
		}
		return p
	}
	conn.Write(adbbridge.Assemble(adbbridge.ACnxn, 0x01000001, 4096, []byte("host::\x00")))
	token := read(adbbridge.AAuth).Data
	sig, _ := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA1, token)
	conn.Write(adbbridge.Assemble(adbbridge.AAuth, 2, 0, sig))
	read(adbbridge.AAuth)
	conn.Write(adbbridge.Assemble(adbbridge.AAuth, 3, 0, append([]byte(pub), 0)))
	if banner := read(adbbridge.ACnxn); !strings.Contains(string(banner.Data), "ro.product.name=x;") {
		t.Fatalf("%q", banner.Data)
	}
	stored := h.await(t, func(s sent) bool { _, ok := s.message.(*pb.AdbPublicKeyMessage); return ok }).message.(*pb.AdbPublicKeyMessage)
	if stored.GetEmail() != "a@b.c" || stored.GetPublicKey() != pub {
		t.Fatal(stored)
	}

	// Released: the bridge closes
	d.Group.Leave("ungroup_request")
	h.await(t, func(s sent) bool { _, ok := s.message.(*pb.ConnectStoppedMessage); return ok })
	if _, err := adbbridge.ReadPacket(conn); err == nil {
		t.Fatal("connection still open")
	}
}
