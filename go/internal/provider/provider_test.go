package provider

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net"
	"sort"
	"strconv"
	"sync"
	"testing"
	"time"
)

// fakeTracker plays the adb server's host:track-devices.
type fakeTracker struct {
	lists chan string
}

func (f *fakeTracker) serve(t *testing.T) string {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		header := make([]byte, 4)
		io.ReadFull(conn, header)
		n, _ := strconv.ParseUint(string(header), 16, 32)
		io.ReadFull(conn, make([]byte, n))
		conn.Write([]byte("OKAY"))
		for list := range f.lists {
			fmt.Fprintf(conn, "%04x%s", len(list), list)
		}
	}()
	return listener.Addr().String()
}

func TestProviderSupervisesAgents(t *testing.T) {
	tracker := &fakeTracker{lists: make(chan string, 8)}
	addr := tracker.serve(t)

	var mu sync.Mutex
	starts := map[string]int{}
	running := map[string][]int{}
	fail := make(chan struct{}, 1)
	p := New(Options{
		ADBAddr:      addr,
		RestartDelay: 20 * time.Millisecond,
		Log:          slog.New(slog.NewTextHandler(io.Discard, nil)),
		Agent: func(ctx context.Context, serial string, ports []int) error {
			mu.Lock()
			starts[serial]++
			running[serial] = ports
			mu.Unlock()
			defer func() {
				mu.Lock()
				delete(running, serial)
				mu.Unlock()
			}()
			select {
			case <-ctx.Done():
				return nil
			case <-fail:
				return fmt.Errorf("boom")
			}
		},
	}, NewPool([]int{7400, 7401, 7402, 7403, 7404, 7405, 7406}))
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { p.Run(ctx); close(done) }()

	tracker.lists <- "a\tdevice\nb\tunauthorized\n10.0.0.1:5555\tdevice\n"
	waitFor(t, func() bool { mu.Lock(); defer mu.Unlock(); return len(running) == 1 })
	mu.Lock()
	if ports := running["a"]; len(ports) != 2 || ports[0] != 7400 || ports[1] != 7401 {
		t.Fatalf("ports %v", running)
	}
	mu.Unlock()

	// b becomes usable; the remote device stays filtered out
	tracker.lists <- "a\tdevice\nb\tdevice\n10.0.0.1:5555\tdevice\n"
	waitFor(t, func() bool { mu.Lock(); defer mu.Unlock(); return len(running) == 2 })
	got := p.Serving()
	sort.Strings(got)
	if fmt.Sprint(got) != "[a b]" {
		t.Fatalf("serving %v", got)
	}

	// A failed agent starts again while adb reports its device
	fail <- struct{}{}
	waitFor(t, func() bool { mu.Lock(); defer mu.Unlock(); return starts["a"]+starts["b"] == 3 && len(running) == 2 })

	// A device that goes away stops its agent and frees its ports
	tracker.lists <- "b\tdevice\n"
	waitFor(t, func() bool { mu.Lock(); defer mu.Unlock(); return len(running) == 1 && running["b"] != nil })
	tracker.lists <- "b\tdevice\nc\tdevice\nd\tdevice\n"
	waitFor(t, func() bool { mu.Lock(); defer mu.Unlock(); return len(running) == 3 })

	cancel()
	close(tracker.lists)
	<-done
	mu.Lock()
	defer mu.Unlock()
	if len(running) != 0 {
		t.Fatalf("agents left running: %v", running)
	}
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatal("condition not met")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestPoolGroups(t *testing.T) {
	pool := NewPool([]int{1, 2, 3, 4, 5})
	a, _ := pool.Take()
	b, _ := pool.Take()
	if _, err := pool.Take(); err != ErrNoPorts {
		t.Fatal("odd port handed out")
	}
	pool.Give(a)
	c, _ := pool.Take()
	if fmt.Sprint(a, b, c) != "[1 2] [3 4] [1 2]" {
		t.Fatal(a, b, c)
	}
}
