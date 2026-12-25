package provider

import (
	"context"
	"fmt"
	"sync"
	"time"
)

// WorkerDevice is a worker device as the API shows it.
type WorkerDevice struct {
	*WorkerRequest
	Serial      string `json:"serial"`
	State       string `json:"state"`
	HasPassword *bool  `json:"hasPassword,omitempty"`
}

type workerEntry struct {
	req         *WorkerRequest
	serial      string
	state       string
	established bool
	failures    int
	owner       *string
	cancel      context.CancelFunc
	done        chan struct{}
	release     chan struct{}
}

// Workers are devices with a worker of their own (vnc) connected through the
// API (remote-devices/workers.ts): the worker runs in the provider, is started
// again when it fails and the device is dropped after MaxFailures failures in
// a row.
type Workers struct {
	p           *Provider
	Webhooks    *Webhooks
	MaxFailures int

	mu      sync.Mutex
	devices map[string]*workerEntry
}

func newWorkers(p *Provider, webhooks *Webhooks) *Workers {
	return &Workers{p: p, Webhooks: webhooks, MaxFailures: 5, devices: map[string]*workerEntry{}}
}

func (e *workerEntry) view() WorkerDevice {
	v := WorkerDevice{WorkerRequest: e.req, Serial: e.serial, State: e.state}
	if e.req.Type == "vnc" {
		has := e.req.Password != nil
		v.HasPassword = &has
	}
	return v
}

func (w *Workers) Has(serial string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.devices[serial] != nil
}

func (w *Workers) List() []WorkerDevice {
	w.mu.Lock()
	defer w.mu.Unlock()
	out := []WorkerDevice{}
	for _, e := range w.devices {
		out = append(out, e.view())
	}
	return out
}

func (w *Workers) Get(serial string) (WorkerDevice, bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	e := w.devices[serial]
	if e == nil {
		return WorkerDevice{}, false
	}
	return e.view(), true
}

func (w *Workers) findLocked(host string, port int) string {
	for _, e := range w.devices {
		if e.req.Host == host && e.req.Port == port {
			return e.serial
		}
	}
	return ""
}

// Connect registers the device and starts its worker.
func (w *Workers) Connect(req *WorkerRequest) (WorkerDevice, error) {
	if w.p.opts.Worker == nil {
		return WorkerDevice{}, ValidationError(fmt.Sprintf("%q devices are not enabled on this provider", req.Type))
	}
	serial := WorkerSerial(req)
	taken := w.p.adbState(serial) != "" || w.p.Remote.Has(serial)
	w.mu.Lock()
	if w.devices[serial] != nil || taken {
		w.mu.Unlock()
		return WorkerDevice{}, ConflictError(fmt.Sprintf("Device %q is already connected", serial))
	}
	if existing := w.findLocked(req.Host, req.Port); existing != "" {
		w.mu.Unlock()
		return WorkerDevice{}, ConflictError(fmt.Sprintf("%s:%d is already connected as %q", req.Host, req.Port, existing))
	}
	ports, err := w.p.pool.Take()
	if err != nil {
		w.mu.Unlock()
		return WorkerDevice{}, CapacityError("No free ports left on the provider")
	}
	ctx, cancel := context.WithCancel(context.Background())
	e := &workerEntry{req: req, serial: serial, state: "connecting", cancel: cancel, done: make(chan struct{})}
	w.devices[serial] = e
	view := e.view()
	w.mu.Unlock()
	if req.Webhook != "" {
		w.Webhooks.Subscribe(serial, req.Webhook)
	}
	w.p.log.Info("connecting worker device", "type", req.Type, "serial", serial, "at", fmt.Sprintf("%s:%d", req.Host, req.Port))
	go w.run(ctx, e, ports)
	return view, nil
}

func (w *Workers) run(ctx context.Context, e *workerEntry, ports []int) {
	defer close(e.done)
	defer w.p.pool.Give(ports)
	for {
		err := w.p.opts.Worker(ctx, e.req, e.serial, ports)
		if ctx.Err() != nil {
			return
		}
		w.mu.Lock()
		e.failures++
		e.state = "connecting"
		failures, established := e.failures, e.established
		w.mu.Unlock()
		w.p.log.Warn("worker failed", "serial", e.serial, "in a row", failures, "err", err)
		if failures >= w.MaxFailures {
			reason, event := fmt.Sprintf("worker failed %d times", failures), "device.connect_failed"
			if established {
				reason, event = "worker_failed", "device.disconnected"
			}
			go w.release(e.serial, map[string]any{"reason": reason}, event)
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(w.p.opts.RestartDelay):
		}
	}
}

func (w *Workers) served(serial string) *workerEntry {
	e := w.devices[serial]
	if e != nil && e.state != "releasing" {
		return e
	}
	return nil
}

func (w *Workers) workerReady(serial string) {
	w.mu.Lock()
	e := w.served(serial)
	if e == nil {
		w.mu.Unlock()
		return
	}
	e.failures = 0
	e.state = "active"
	first := !e.established
	e.established = true
	w.mu.Unlock()
	if first {
		w.p.log.Info("worker device connected", "serial", serial)
		w.Webhooks.Emit(serial, "device.connected", nil)
	}
	w.Webhooks.Emit(serial, "device.ready", nil)
}

func (w *Workers) workerState(serial string, busy bool, email, reason string) {
	w.mu.Lock()
	e := w.served(serial)
	if e == nil {
		w.mu.Unlock()
		return
	}
	data := map[string]any{}
	if email != "" {
		data["email"] = email
	}
	if busy {
		if e.owner != nil && *e.owner == email && email != "" {
			w.mu.Unlock()
			return
		}
		e.owner = &email
		w.mu.Unlock()
		w.Webhooks.Emit(serial, "device.acquired", data)
		return
	}
	if e.owner == nil {
		w.mu.Unlock()
		return
	}
	if *e.owner != "" {
		data["email"] = *e.owner
	}
	e.owner = nil
	w.mu.Unlock()
	if named, ok := releaseReasons[reason]; ok {
		reason = named
	}
	if reason != "" {
		data["reason"] = reason
	}
	w.Webhooks.Emit(serial, "device.released", data)
}

// Disconnect stops the device at host:port in the background.
func (w *Workers) Disconnect(host string, port int) (string, bool) {
	w.mu.Lock()
	serial := w.findLocked(host, port)
	w.mu.Unlock()
	if serial == "" {
		return "", false
	}
	go w.release(serial, map[string]any{"reason": "api"}, "device.disconnected")
	return serial, true
}

func (w *Workers) release(serial string, data map[string]any, event string) {
	w.mu.Lock()
	e := w.devices[serial]
	if e == nil {
		w.mu.Unlock()
		return
	}
	if e.release != nil {
		wait := e.release
		w.mu.Unlock()
		<-wait
		return
	}
	e.release = make(chan struct{})
	e.state = "releasing"
	w.mu.Unlock()
	w.p.log.Info("releasing worker device", "serial", serial)
	w.Webhooks.Emit(serial, event, data)
	w.Webhooks.Unsubscribe(serial)
	e.cancel()
	<-e.done
	w.mu.Lock()
	delete(w.devices, serial)
	w.mu.Unlock()
	close(e.release)
}

func (w *Workers) shutdown() {
	w.mu.Lock()
	serials := make([]string, 0, len(w.devices))
	for serial := range w.devices {
		serials = append(serials, serial)
	}
	w.mu.Unlock()
	var wg sync.WaitGroup
	for _, serial := range serials {
		wg.Add(1)
		go func() {
			defer wg.Done()
			w.release(serial, map[string]any{"reason": "shutdown"}, "device.disconnected")
		}()
	}
	wg.Wait()
}
