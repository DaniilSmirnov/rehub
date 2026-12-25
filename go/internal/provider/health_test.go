package provider

import (
	"context"
	"io"
	"log/slog"
	"net"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb/adbtest"
)

func TestStuckDeviceIsReconnected(t *testing.T) {
	const serial = "10.0.0.2:5555"
	server, err := adbtest.Start(serial)
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	var healthy atomic.Bool
	var connects, disconnects atomic.Int32
	server.Shell = func(command string) (string, bool) {
		if command == "getprop ro.build.version.sdk" {
			return "34\n", healthy.Load()
		}
		return "", true
	}
	server.Host = func(req string) (string, bool) {
		switch req {
		case "host:connect:" + serial:
			connects.Add(1)
			healthy.Store(true)
			return "connected to " + serial, true
		case "host:disconnect:" + serial:
			disconnects.Add(1)
			return "disconnected " + serial, true
		}
		return "unknown", false
	}

	var mu sync.Mutex
	starts, running := 0, 0
	p := New(Options{
		ADBAddr:     server.Addr,
		AllowRemote: true,
		Log:         slog.New(slog.NewTextHandler(io.Discard, nil)),
		Health:      HealthOptions{Interval: 20 * time.Millisecond, Settle: time.Millisecond, RetryDelay: time.Hour},
		Agent: func(ctx context.Context, s string, ports []int) error {
			mu.Lock()
			starts++
			running++
			mu.Unlock()
			<-ctx.Done()
			mu.Lock()
			running--
			mu.Unlock()
			return nil
		},
	}, NewPool([]int{1, 2}))

	// In use: failed checks are not counted
	p.SetBusy(serial, true, "", "")
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { p.Run(ctx); close(done) }()
	waitFor(t, func() bool { mu.Lock(); defer mu.Unlock(); return running == 1 })
	time.Sleep(150 * time.Millisecond)
	if connects.Load() != 0 {
		t.Fatal("a busy device was reconnected")
	}

	// Released: three failures make it stuck, it is reconnected and served again
	p.SetBusy(serial, false, "", "")
	waitFor(t, func() bool { mu.Lock(); defer mu.Unlock(); return starts == 2 && running == 1 })
	if connects.Load() != 1 || disconnects.Load() != 1 {
		t.Fatalf("connects %d disconnects %d", connects.Load(), disconnects.Load())
	}
	if p.h.isStuck(serial) {
		t.Fatal("still stuck")
	}
	cancel()
	<-done
}

func TestUSBRecoveryRestartsAdbd(t *testing.T) {
	server, err := adbtest.Start("usb1")
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	var healthy atomic.Bool
	var restarts atomic.Int32
	server.Shell = func(string) (string, bool) { return "34\n", healthy.Load() }
	server.Local = func(address string, conn net.Conn) bool {
		if address == "usb:" {
			restarts.Add(1)
			healthy.Store(true)
			conn.Write([]byte("restarting in USB mode\n"))
		}
		return false
	}
	var starts atomic.Int32
	p := New(Options{
		ADBAddr: server.Addr,
		Log:     slog.New(slog.NewTextHandler(io.Discard, nil)),
		Health:  HealthOptions{Interval: 20 * time.Millisecond, Settle: time.Millisecond},
		Agent: func(ctx context.Context, _ string, _ []int) error {
			starts.Add(1)
			<-ctx.Done()
			return nil
		},
	}, NewPool([]int{1, 2}))
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { p.Run(ctx); close(done) }()
	waitFor(t, func() bool { return starts.Load() == 2 })
	if restarts.Load() != 1 {
		t.Fatalf("adbd restarted %d times", restarts.Load())
	}
	cancel()
	<-done
}

func TestDiagnose(t *testing.T) {
	server, err := adbtest.Start("usb2")
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	server.Shell = func(string) (string, bool) { return "34\n", true }
	var p *Provider
	p = New(Options{
		ADBAddr: server.Addr,
		Log:     slog.New(slog.NewTextHandler(io.Discard, nil)),
		Agent: func(ctx context.Context, serial string, _ []int) error {
			p.Ready(serial)
			<-ctx.Done()
			return nil
		},
	}, NewPool([]int{1, 2}))
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { p.Run(ctx); close(done) }()
	defer func() { cancel(); <-done }()

	if _, err := p.Diagnose(ctx, "nope", false); err == nil {
		t.Fatal("unknown device diagnosed")
	}
	waitFor(t, func() bool { d, _ := p.diag.get("usb2"); return d.Status == "ready" })
	body, err := p.Diagnose(ctx, "usb2", false)
	if err != nil {
		t.Fatal(err)
	}
	reply := body.(map[string]any)["diagnostics"].(diagnosticsReply)
	if !reply.CanRetry || reply.RetryBlockedReason != nil || len(reply.History) != 2 {
		t.Fatalf("%+v", reply)
	}
	p.SetBusy("usb2", true, "", "")
	if _, err := p.Diagnose(ctx, "usb2", true); err == nil || err.Error() != "Device is in use" {
		t.Fatal(err)
	}
}
