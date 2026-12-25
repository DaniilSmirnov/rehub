package provider

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
)

// HealthOptions tune the checks of lib/units/provider/ADBObserver: every
// Interval each idle device runs getprop; after MaxFailures failures in a row
// it is stuck: its agent stops and the provider reconnects it, backing off
// from 30 s to 5 min between attempts.
type HealthOptions struct {
	Interval    time.Duration
	Timeout     time.Duration
	MaxFailures int
	// Reconnect a device idle this long (--idle-device-reconnect); 0 never
	IdleReconnect time.Duration
	// Wait after a reconnect before looking at the device list
	Settle time.Duration
	// First wait after a failed recovery; it doubles up to 5 min
	RetryDelay time.Duration
}

func (o *HealthOptions) defaults() {
	if o.Interval == 0 {
		o.Interval = 30 * time.Second
	}
	if o.Timeout == 0 {
		o.Timeout = 5 * time.Second
	}
	if o.MaxFailures == 0 {
		o.MaxFailures = 3
	}
	if o.Settle == 0 {
		o.Settle = 1500 * time.Millisecond
	}
	if o.RetryDelay == 0 {
		o.RetryDelay = 30 * time.Second
	}
}

type recovery struct {
	attempt int
	next    time.Time
}

type health struct {
	mu           sync.Mutex
	busy         map[string]bool
	failures     map[string]int
	stuck        map[string]bool
	idleSince    map[string]time.Time
	recoveries   map[string]recovery
	reconnecting map[string]bool
	// Serials with a manual recovery (from the diagnostics panel) under way
	manual map[string]bool
}

func newHealth() health {
	return health{
		busy: map[string]bool{}, failures: map[string]int{}, stuck: map[string]bool{},
		idleSince: map[string]time.Time{}, recoveries: map[string]recovery{}, reconnecting: map[string]bool{}, manual: map[string]bool{},
	}
}

func (h *health) isStuck(serial string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.stuck[serial]
}

func (h *health) isBusy(serial string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.busy[serial]
}

func (h *health) forget(serial string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.busy, serial)
	delete(h.failures, serial)
	delete(h.stuck, serial)
	delete(h.idleSince, serial)
	delete(h.recoveries, serial)
}

// SetBusy is called by an agent when a user takes or releases its device: a
// device in use is never checked or reconnected. email is the owner's,
// reason why it was released.
func (p *Provider) SetBusy(serial string, busy bool, email, reason string) {
	p.h.mu.Lock()
	if busy {
		p.h.busy[serial] = true
		delete(p.h.idleSince, serial)
	} else {
		delete(p.h.busy, serial)
	}
	p.h.mu.Unlock()
	p.Remote.workerState(serial, busy, email, reason)
	p.Workers.workerState(serial, busy, email, reason)
}

func (p *Provider) healthLoop(ctx context.Context) {
	ticker := time.NewTicker(p.opts.Health.Interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			p.checkHealth(ctx)
		}
	}
}

func (p *Provider) checkHealth(ctx context.Context) {
	p.mu.Lock()
	states := make(map[string]string, len(p.state))
	for serial, state := range p.state {
		states[serial] = state
	}
	p.mu.Unlock()
	ok, bad := 0, 0
	for serial, state := range states {
		if ctx.Err() != nil {
			return
		}
		if p.h.isBusy(serial) {
			ok++
			continue
		}
		if p.h.isStuck(serial) || state == "offline" {
			bad++
			p.recover(ctx, serial, state)
			continue
		}
		// Authorization and boot modes need a person, not a reconnect
		if state != "device" {
			bad++
			continue
		}
		if p.idleTooLong(ctx, serial, state) {
			continue
		}
		if p.probe(ctx, serial) {
			p.h.mu.Lock()
			delete(p.h.failures, serial)
			delete(p.h.recoveries, serial)
			p.h.mu.Unlock()
			ok++
			continue
		}
		if p.h.isBusy(serial) {
			ok++
			continue
		}
		bad++
		p.h.mu.Lock()
		p.h.failures[serial]++
		stuck := p.h.failures[serial] >= p.opts.Health.MaxFailures
		if stuck {
			delete(p.h.failures, serial)
			p.h.stuck[serial] = true
		}
		p.h.mu.Unlock()
		if stuck && p.Remote.lost(serial, "stuck") {
			continue
		}
		if stuck {
			p.diag.record(serial, "waiting", strconv.Itoa(p.opts.Health.MaxFailures)+" health checks failed", "healthcheck_failed", time.Time{})
			p.log.Warn("device is stuck", "serial", serial, "failures", p.opts.Health.MaxFailures)
			p.stop(serial)
			p.recover(ctx, serial, state)
		}
	}
	p.log.Info("healthcheck", "ok", ok, "bad", bad)
}

func (p *Provider) probe(ctx context.Context, serial string) bool {
	ctx, cancel := context.WithTimeout(ctx, p.opts.Health.Timeout)
	defer cancel()
	client := &adb.Client{Addr: p.opts.ADBAddr, Serial: serial, Timeout: p.opts.Health.Timeout}
	_, err := client.ShellOutput(ctx, "getprop ro.build.version.sdk")
	return err == nil
}

func (p *Provider) idleTooLong(ctx context.Context, serial, state string) bool {
	// The API owns the connection of its devices
	if p.opts.Health.IdleReconnect == 0 || p.Remote.Has(serial) {
		return false
	}
	now := time.Now()
	p.h.mu.Lock()
	since, seen := p.h.idleSince[serial]
	if !seen || now.Sub(since) < p.opts.Health.IdleReconnect {
		if !seen {
			p.h.idleSince[serial] = now
		}
		p.h.mu.Unlock()
		return false
	}
	p.h.idleSince[serial] = now
	p.h.mu.Unlock()
	ok := p.reconnect(ctx, serial, state)
	p.log.Info("reconnected idle device", "serial", serial, "idle", now.Sub(since).Round(time.Minute), "ok", ok)
	return true
}

func (p *Provider) recover(ctx context.Context, serial, state string) {
	wireless := strings.Contains(serial, ":")
	if p.Remote.Has(serial) || p.h.isBusy(serial) || (!wireless && state != "device") {
		return
	}
	p.h.mu.Lock()
	previous := p.h.recoveries[serial]
	if time.Now().Before(previous.next) {
		p.h.mu.Unlock()
		return
	}
	p.h.mu.Unlock()
	attempt := previous.attempt + 1
	p.log.Info("recovering device", "serial", serial, "attempt", attempt)
	p.diag.record(serial, "recovering", fmt.Sprintf("Recovery attempt %d started", attempt), "", time.Time{})
	ok := p.reconnect(ctx, serial, state)
	var next time.Time
	p.h.mu.Lock()
	if ok {
		delete(p.h.recoveries, serial)
	} else {
		shift := min(attempt-1, 4)
		next = time.Now().Add(min(5*time.Minute, p.opts.Health.RetryDelay<<shift))
		p.h.recoveries[serial] = recovery{attempt: attempt, next: next}
	}
	p.h.mu.Unlock()
	if ok {
		p.diag.record(serial, "starting", fmt.Sprintf("Recovery attempt %d: transport restored", attempt), "", time.Time{})
	} else {
		p.diag.record(serial, "waiting", fmt.Sprintf("Recovery attempt %d: failed", attempt), "", next)
	}
	p.log.Info("device recovery", "serial", serial, "attempt", attempt, "ok", ok)
}

// reconnect drops and re-establishes a TCP device, or restarts adbd of a USB
// one, and starts its agent when the device came back.
func (p *Provider) reconnect(ctx context.Context, serial, state string) bool {
	p.h.mu.Lock()
	if p.h.reconnecting[serial] || p.h.busy[serial] {
		p.h.mu.Unlock()
		return false
	}
	p.h.reconnecting[serial] = true
	p.h.mu.Unlock()
	defer func() {
		p.h.mu.Lock()
		delete(p.h.reconnecting, serial)
		p.h.mu.Unlock()
	}()

	rctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	if strings.Contains(serial, ":") {
		_ = adb.Disconnect(rctx, p.opts.ADBAddr, serial)
		if err := adb.Connect(rctx, p.opts.ADBAddr, serial); err != nil {
			p.log.Warn("unable to connect device", "serial", serial, "err", err)
			return false
		}
	} else {
		// The command travels to the device, so only a working transport helps
		if state != "device" && state != "unauthorized" {
			return false
		}
		client := &adb.Client{Addr: p.opts.ADBAddr, Serial: serial}
		if restarted, err := client.RestartUSB(rctx); err != nil || !restarted {
			return false
		}
	}
	select {
	case <-ctx.Done():
		return false
	case <-time.After(p.opts.Health.Settle):
	}
	devices, err := adb.Devices(rctx, p.opts.ADBAddr)
	if err != nil {
		return false
	}
	for _, d := range devices {
		if d.Serial == serial && d.State == "device" {
			p.h.mu.Lock()
			delete(p.h.stuck, serial)
			p.h.mu.Unlock()
			p.mu.Lock()
			_, tracked := p.state[serial]
			if tracked {
				p.state[serial] = "device"
			}
			p.mu.Unlock()
			if tracked && p.wanted(serial) {
				p.start(ctx, serial)
			}
			return true
		}
	}
	return false
}
