package provider

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/device"
)

// IOSOptions configure an iOS provider.
type IOSOptions struct {
	Name string
	// Lists the attached devices (`ios list`)
	List func(ctx context.Context) ([]string, error)
	// Serves one device until ctx ends or it fails
	Agent Agent
	// Leaves devices out; nil serves all
	Filter func(udid string) bool
	Log    *slog.Logger
	// How often devices are looked for; 0 is 2 s
	Interval time.Duration
	// Wait before starting a failed device again; 0 is 10 s
	RestartDelay time.Duration
	// How long a device may take to become ready; 0 is 10 min
	StartupTimeout time.Duration
}

type iosWorker struct {
	cancel context.CancelFunc
	done   chan struct{}
	ready  bool
	kick   chan struct{}
}

// IOSProvider serves the iPhones go-ios sees, one agent each
// (lib/units/ios-provider with the go-ios backend).
type IOSProvider struct {
	opts IOSOptions
	pool *Pool
	log  *slog.Logger
	diag diagnostics

	mu       sync.Mutex
	attached map[string]bool
	workers  map[string]*iosWorker
	busy     map[string]bool
	manual   map[string]bool
	stopping bool
}

// NewIOS makes an iOS provider giving devices ports from pool.
func NewIOS(opts IOSOptions, pool *Pool) *IOSProvider {
	if opts.Interval == 0 {
		opts.Interval = 2 * time.Second
	}
	if opts.RestartDelay == 0 {
		opts.RestartDelay = 10 * time.Second
	}
	if opts.StartupTimeout == 0 {
		opts.StartupTimeout = 10 * time.Minute
	}
	log := opts.Log
	if log == nil {
		log = slog.Default()
	}
	return &IOSProvider{opts: opts, pool: pool, log: log,
		attached: map[string]bool{}, workers: map[string]*iosWorker{}, busy: map[string]bool{}, manual: map[string]bool{}}
}

// Run looks for devices until ctx ends, then stops every agent.
func (p *IOSProvider) Run(ctx context.Context) {
	p.log.Info("Listening for devices")
	for {
		p.refresh(ctx)
		select {
		case <-ctx.Done():
			p.mu.Lock()
			p.stopping = true
			workers := p.workers
			p.workers = map[string]*iosWorker{}
			p.mu.Unlock()
			for _, w := range workers {
				w.cancel()
				<-w.done
			}
			return
		case <-time.After(p.opts.Interval):
		}
	}
}

func (p *IOSProvider) refresh(ctx context.Context) error {
	udids, err := p.opts.List(ctx)
	if err != nil {
		if ctx.Err() == nil {
			p.log.Error("iOS discovery failed", "err", err)
		}
		return err
	}
	seen := map[string]bool{}
	for _, udid := range udids {
		if udid == "" {
			continue
		}
		if p.opts.Filter != nil && !p.opts.Filter(udid) {
			continue
		}
		seen[udid] = true
	}
	p.mu.Lock()
	var added, removed []string
	for udid := range seen {
		if !p.attached[udid] {
			p.attached[udid] = true
			added = append(added, udid)
		}
	}
	for udid := range p.attached {
		if !seen[udid] {
			delete(p.attached, udid)
			removed = append(removed, udid)
		}
	}
	p.mu.Unlock()
	for _, udid := range removed {
		p.log.Info("Detached device", "serial", udid)
		p.diag.record(udid, "disconnected", "iOS device is no longer detected", "ios_disconnected", time.Time{})
		p.stop(udid)
	}
	for _, udid := range added {
		p.log.Info("Connected device", "serial", udid)
		p.diag.record(udid, "starting", "iOS device detected", "", time.Time{})
		p.start(ctx, udid)
	}
	return nil
}

func (p *IOSProvider) start(ctx context.Context, udid string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.stopping || p.workers[udid] != nil || !p.attached[udid] {
		return
	}
	wctx, cancel := context.WithCancel(ctx)
	w := &iosWorker{cancel: cancel, done: make(chan struct{}), kick: make(chan struct{}, 1)}
	p.workers[udid] = w
	go p.serve(wctx, udid, w)
}

func (p *IOSProvider) stop(udid string) {
	p.mu.Lock()
	w := p.workers[udid]
	delete(p.workers, udid)
	delete(p.busy, udid)
	p.mu.Unlock()
	if w != nil {
		w.cancel()
		<-w.done
	}
}

// serve runs the agent of a device, again after each failure, until ctx ends.
func (p *IOSProvider) serve(ctx context.Context, udid string, w *iosWorker) {
	defer close(w.done)
	for attempt := 1; ctx.Err() == nil; attempt++ {
		ports, err := p.pool.Take()
		if err != nil {
			p.diag.record(udid, "waiting", "No free ports", "", time.Now().Add(p.opts.RestartDelay))
		} else {
			p.diag.record(udid, "starting", fmt.Sprintf("Recovery attempt %d started", attempt), "", time.Time{})
			p.log.Info("Starting work for device", "serial", udid, "ports", ports)
			err = p.runOnce(ctx, udid, w, ports)
			p.pool.Give(ports)
			p.mu.Lock()
			w.ready = false
			delete(p.busy, udid)
			p.mu.Unlock()
			if ctx.Err() != nil {
				return
			}
			if err == nil {
				err = errors.New("iOS worker stopped")
			}
			p.log.Error("iOS Device process error", "serial", udid, "err", err)
			p.diag.record(udid, "waiting", err.Error(), "worker_failed", time.Now().Add(p.opts.RestartDelay))
		}
		select {
		case <-ctx.Done():
			return
		case <-w.kick:
		case <-time.After(p.opts.RestartDelay):
		}
	}
}

func (p *IOSProvider) runOnce(ctx context.Context, udid string, w *iosWorker, ports []int) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	timedOut := make(chan struct{})
	timer := time.AfterFunc(p.opts.StartupTimeout, func() {
		p.mu.Lock()
		ready := w.ready
		p.mu.Unlock()
		if !ready {
			p.diag.record(udid, "recovering", "Worker startup timed out", "worker_timeout", time.Time{})
			close(timedOut)
			cancel()
		}
	})
	defer timer.Stop()
	err := p.opts.Agent(ctx, udid, ports)
	select {
	case <-timedOut:
		return errors.New("Worker startup timed out")
	default:
	}
	return err
}

// Ready is called by an agent once its device serves.
func (p *IOSProvider) Ready(udid string) {
	p.mu.Lock()
	if w := p.workers[udid]; w != nil {
		w.ready = true
	}
	p.mu.Unlock()
	p.log.Info("iOS Device process is ready", "serial", udid)
	p.diag.record(udid, "ready", "Worker is ready", "", time.Time{})
}

// SetBusy is told when a user takes or releases a device.
func (p *IOSProvider) SetBusy(udid string, busy bool, _, _ string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if busy {
		p.busy[udid] = true
	} else {
		delete(p.busy, udid)
	}
}

// Diagnose answers a diagnostics request; retry restarts the device's agent.
func (p *IOSProvider) Diagnose(ctx context.Context, udid string, retry bool) (any, error) {
	diagnostic, ok := p.diag.get(udid)
	if !ok {
		return nil, errors.New("No diagnostics recorded for this device")
	}
	p.mu.Lock()
	blocked := ""
	if p.busy[udid] {
		blocked = "Device is in use"
	}
	inProgress := p.manual[udid]
	stopping := p.stopping
	if retry {
		switch {
		case stopping:
			p.mu.Unlock()
			return nil, errors.New("Provider is stopping")
		case blocked != "":
			p.mu.Unlock()
			return nil, errors.New(blocked)
		case inProgress:
			p.mu.Unlock()
			return nil, errors.New("Recovery is already running")
		}
		p.manual[udid] = true
	}
	p.mu.Unlock()
	if retry {
		p.diag.record(udid, "recovering", "Manual recovery requested", "", time.Time{})
		go p.retry(ctx, udid)
		diagnostic, _ = p.diag.get(udid)
	}
	p.mu.Lock()
	inProgress = p.manual[udid]
	p.mu.Unlock()
	reply := diagnosticsReply{Diagnostic: diagnostic, CanRetry: !stopping && blocked == "" && !inProgress, InProgress: inProgress}
	if blocked != "" {
		reply.RetryBlockedReason = &blocked
	}
	return map[string]any{"diagnostics": reply}, nil
}

func (p *IOSProvider) retry(ctx context.Context, udid string) {
	defer func() {
		p.mu.Lock()
		delete(p.manual, udid)
		p.mu.Unlock()
	}()
	p.refresh(ctx)
	p.mu.Lock()
	attached := p.attached[udid]
	p.mu.Unlock()
	if !attached {
		p.diag.record(udid, "disconnected", "iOS device is not connected; check USB or start the simulator", "", time.Time{})
		return
	}
	p.stop(udid)
	p.start(ctx, udid)
}

// ServeControl answers diagnostics requests on the provider's own connection
// to the processor until ctx ends.
func (p *IOSProvider) ServeControl(ctx context.Context, transport *device.Transport) {
	serveControl(ctx, transport, p.Diagnose)
}

// Has tells whether a device is attached.
func (p *IOSProvider) Has(udid string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.attached[udid]
}
