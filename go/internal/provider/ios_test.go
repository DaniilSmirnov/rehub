package provider

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestIOSProvider(t *testing.T) {
	var mu sync.Mutex
	devices := []string{"A", "B"}
	var starts atomic.Int32
	var p *IOSProvider
	p = NewIOS(IOSOptions{
		Name: "ios", Interval: 10 * time.Millisecond, RestartDelay: 20 * time.Millisecond, StartupTimeout: time.Minute,
		Log:    slog.New(slog.NewTextHandler(io.Discard, nil)),
		Filter: func(udid string) bool { return udid != "B" },
		List: func(context.Context) ([]string, error) {
			mu.Lock()
			defer mu.Unlock()
			return append([]string(nil), devices...), nil
		},
		Agent: func(ctx context.Context, udid string, ports []int) error {
			if len(ports) != 4 {
				t.Errorf("ports %v", ports)
			}
			if starts.Add(1) == 1 {
				return errors.New("WDA did not start")
			}
			p.Ready(udid)
			<-ctx.Done()
			return nil
		},
	}, NewPoolOf([]int{1, 2, 3, 4, 5, 6, 7, 8}, 4))
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { p.Run(ctx); close(done) }()

	waitFor(t, func() bool { d, _ := p.diag.get("A"); return d.Status == "ready" })
	if starts.Load() != 2 {
		t.Fatal("not restarted after a failure", starts.Load())
	}
	if _, ok := p.diag.get("B"); ok {
		t.Fatal("filtered device served")
	}
	p.SetBusy("A", true, "a@b.c", "")
	if _, err := p.Diagnose(ctx, "A", true); err == nil || err.Error() != "Device is in use" {
		t.Fatal(err)
	}
	p.SetBusy("A", false, "", "")
	if _, err := p.Diagnose(ctx, "A", true); err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return starts.Load() == 3 })
	waitFor(t, func() bool { d, _ := p.diag.get("A"); return d.Status == "ready" })

	mu.Lock()
	devices = nil
	mu.Unlock()
	waitFor(t, func() bool { d, _ := p.diag.get("A"); return d.Status == "disconnected" })
	cancel()
	<-done
}
