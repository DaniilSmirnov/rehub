// Package provider finds the devices of an adb server and runs an agent for
// each usable one (lib/units/provider): ports come from a fixed pool, an agent
// that fails is started again while adb still reports its device.
package provider

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
)

// Ports each device takes: screen and remote adb, always in this order, so a
// port keeps serving the same kind of service.
const PortsPerDevice = 2

// Pool hands out ports in fixed groups.
type Pool struct {
	mu   sync.Mutex
	free [][]int
}

func NewPool(ports []int) *Pool {
	p := &Pool{}
	for i := 0; i+PortsPerDevice <= len(ports); i += PortsPerDevice {
		p.free = append(p.free, append([]int(nil), ports[i:i+PortsPerDevice]...))
	}
	return p
}

var ErrNoPorts = errors.New("no free ports")

func (p *Pool) Take() ([]int, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if len(p.free) == 0 {
		return nil, ErrNoPorts
	}
	ports := p.free[0]
	p.free = p.free[1:]
	return ports, nil
}

func (p *Pool) Give(ports []int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.free = append(p.free, ports)
}

// Agent runs one device until ctx ends or it fails.
type Agent func(ctx context.Context, serial string, ports []int) error

// Options configure a provider.
type Options struct {
	ADBAddr     string
	AllowRemote bool
	// Serials to serve; empty serves all
	Serials []string
	// Wait before starting a failed agent again
	RestartDelay time.Duration
	Agent        Agent
	Log          *slog.Logger
	Health       HealthOptions
	// Starts the adb server when it is unreachable (--adb-autostart); nil never
	StartServer func(ctx context.Context) error
}

type worker struct {
	cancel context.CancelFunc
	done   chan struct{}
	ports  []int
}

// Provider supervises one agent per usable device.
type Provider struct {
	opts  Options
	pool  *Pool
	log   *slog.Logger
	mu    sync.Mutex
	state map[string]string
	work  map[string]*worker
	ready map[string]bool
	h     health
	diag  diagnostics
}

func New(opts Options, pool *Pool) *Provider {
	if opts.RestartDelay == 0 {
		opts.RestartDelay = 10 * time.Second
	}
	opts.Health.defaults()
	return &Provider{opts: opts, pool: pool, log: opts.Log, state: map[string]string{}, work: map[string]*worker{}, ready: map[string]bool{}, h: newHealth()}
}

func (p *Provider) wanted(serial string) bool {
	if serial == "" || serial == "????????????" {
		p.log.Warn("adb lists a weird device", "serial", serial)
		return false
	}
	if !p.opts.AllowRemote && strings.Contains(serial, ":") {
		return false
	}
	if len(p.opts.Serials) == 0 {
		return true
	}
	for _, s := range p.opts.Serials {
		if s == serial {
			return true
		}
	}
	return false
}

// Run tracks the adb server until ctx ends, then stops every agent.
func (p *Provider) Run(ctx context.Context) {
	healthDone := make(chan struct{})
	go func() {
		defer close(healthDone)
		p.healthLoop(ctx)
	}()
	defer func() { <-healthDone }()
	var starting sync.Mutex
	adb.Track(ctx, p.opts.ADBAddr, func(devices []adb.Device) {
		if devices == nil {
			// The server is unreachable: keep the agents, adb may come back
			return
		}
		p.update(ctx, devices)
	}, func(err error) {
		p.log.Warn("adb server unreachable", "addr", p.opts.ADBAddr, "err", err)
		if p.opts.StartServer != nil && starting.TryLock() {
			go func() {
				defer starting.Unlock()
				if err := p.opts.StartServer(ctx); err != nil {
					p.log.Error("unable to start the adb server", "err", err)
				}
			}()
		}
	})
	p.mu.Lock()
	var all []*worker
	for _, w := range p.work {
		all = append(all, w)
	}
	p.mu.Unlock()
	for _, w := range all {
		w.cancel()
		<-w.done
	}
}

// Serving lists the serials that have an agent.
func (p *Provider) Serving() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	var out []string
	for serial := range p.work {
		out = append(out, serial)
	}
	return out
}

func (p *Provider) update(ctx context.Context, devices []adb.Device) {
	seen := map[string]bool{}
	for _, d := range devices {
		if !p.wanted(d.Serial) {
			continue
		}
		seen[d.Serial] = true
		p.mu.Lock()
		old := p.state[d.Serial]
		p.state[d.Serial] = d.State
		_, running := p.work[d.Serial]
		p.mu.Unlock()
		if old != d.State {
			p.log.Info("device state", "serial", d.Serial, "state", d.State, "was", old)
			status, reason, detail := "starting", "", "ADB: "+d.State
			if d.State != "device" {
				status, reason = "waiting", d.State
			}
			if old != "" {
				detail = "ADB: " + old + " → " + d.State
			}
			p.diag.record(d.Serial, status, detail, reason, time.Time{})
		}
		if old == "device" && d.State != "device" && running {
			// Its worker can only fail now: start it again once adb has the device back
			p.log.Info("device went offline", "serial", d.Serial, "state", d.State)
			p.stop(d.Serial)
			running = false
		}
		if d.State == "device" && !running && !p.h.isStuck(d.Serial) {
			p.start(ctx, d.Serial)
		}
	}
	p.mu.Lock()
	var gone []string
	for serial := range p.state {
		if !seen[serial] {
			gone = append(gone, serial)
			delete(p.state, serial)
		}
	}
	p.mu.Unlock()
	for _, serial := range gone {
		p.log.Info("device disconnected", "serial", serial)
		p.diag.record(serial, "disconnected", "Device disappeared from ADB", "connection_lost", time.Time{})
		p.h.forget(serial)
		p.stop(serial)
	}
}

func (p *Provider) start(ctx context.Context, serial string) {
	p.mu.Lock()
	if _, running := p.work[serial]; running {
		p.mu.Unlock()
		return
	}
	ports, err := p.pool.Take()
	if err != nil {
		p.mu.Unlock()
		p.log.Error("unable to serve device", "serial", serial, "err", err)
		return
	}
	workCtx, cancel := context.WithCancel(ctx)
	w := &worker{cancel: cancel, done: make(chan struct{}), ports: ports}
	p.work[serial] = w
	p.mu.Unlock()
	go func() {
		defer close(w.done)
		defer p.pool.Give(ports)
		for {
			p.log.Info("starting device agent", "serial", serial, "ports", ports)
			err := p.opts.Agent(workCtx, serial, ports)
			if workCtx.Err() != nil {
				return
			}
			p.log.Error("device agent failed", "serial", serial, "err", err)
			p.mu.Lock()
			delete(p.ready, serial)
			p.mu.Unlock()
			detail := "device agent failed"
			if err != nil {
				detail = err.Error()
			}
			p.diag.record(serial, "waiting", detail, "worker_failed", time.Time{})
			select {
			case <-workCtx.Done():
				return
			case <-time.After(p.opts.RestartDelay):
			}
			// Starting it on a device adb does not report usable only fails again
			p.mu.Lock()
			usable := p.state[serial] == "device" && !p.h.isStuck(serial)
			if !usable && p.work[serial] == w {
				delete(p.work, serial)
			}
			p.mu.Unlock()
			if !usable {
				p.log.Info("device not ready in adb, waiting for it", "serial", serial)
				return
			}
		}
	}()
}

func (p *Provider) stop(serial string) {
	p.mu.Lock()
	w := p.work[serial]
	delete(p.work, serial)
	delete(p.ready, serial)
	p.mu.Unlock()
	if w != nil {
		w.cancel()
		<-w.done
	}
}
