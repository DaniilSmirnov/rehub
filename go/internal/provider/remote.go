package provider

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
)

// RemoteDevice is an adb device connected through the API, as the API shows it.
type RemoteDevice struct {
	Type string `json:"type"`
	*ConnectRequest
	Serial string `json:"serial"`
	// connecting until adb has it and its agent is ready; active; releasing
	State    string  `json:"state"`
	Acquired bool    `json:"acquired"`
	Owner    *string `json:"owner"`
}

type remoteEntry struct {
	req    *ConnectRequest
	serial string
	state  string
	ready  bool
	// Email of the owner, "" for an owner without one; nil when free
	owner    *string
	recovery *time.Timer
	release  chan struct{}
}

// RemoteDevices are devices the API connected with `adb connect`
// (remote-devices/manager.ts). The provider never runs adb connect for them
// again: an established one that goes offline or loses its agent has
// RecoveryTimeout to come back, then it is disconnected.
type RemoteDevices struct {
	p               *Provider
	ConnectTimeout  time.Duration
	RecoveryTimeout time.Duration
	Webhooks        *Webhooks

	mu      sync.Mutex
	devices map[string]*remoteEntry
}

// releaseReasons are the worker's leave reasons as webhooks name them
var releaseReasons = map[string]string{"ungroup_request": "manual", "automatic_timeout": "idle_timeout", "timeout": "idle_timeout"}

func newRemoteDevices(p *Provider, webhooks *Webhooks) *RemoteDevices {
	return &RemoteDevices{p: p, ConnectTimeout: 15 * time.Second, RecoveryTimeout: 30 * time.Second, Webhooks: webhooks, devices: map[string]*remoteEntry{}}
}

func (r *RemoteDevices) Has(serial string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	_, ok := r.devices[serial]
	return ok
}

func (r *RemoteDevices) isReleasing(serial string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	e := r.devices[serial]
	return e != nil && e.state == "releasing"
}

func (e *remoteEntry) view() RemoteDevice {
	state := e.state
	if state == "active" && !e.ready {
		state = "connecting"
	}
	var owner *string
	if e.owner != nil && *e.owner != "" {
		owner = e.owner
	}
	return RemoteDevice{Type: "adb", ConnectRequest: e.req, Serial: e.serial, State: state, Acquired: e.owner != nil, Owner: owner}
}

func (r *RemoteDevices) List() []RemoteDevice {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []RemoteDevice{}
	for _, e := range r.devices {
		out = append(out, e.view())
	}
	return out
}

func (r *RemoteDevices) Get(serial string) (RemoteDevice, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	e := r.devices[serial]
	if e == nil {
		return RemoteDevice{}, false
	}
	return e.view(), true
}

// Overrides are the device settings the request asked for.
func (r *RemoteDevices) Overrides(serial string) *DeviceOverrides {
	r.mu.Lock()
	defer r.mu.Unlock()
	e := r.devices[serial]
	if e == nil {
		return nil
	}
	o := &DeviceOverrides{Silent: e.req.Silent, SilentAllowedEmail: e.req.Emails, ConnectURL: e.req.ConnectCommand,
		GroupID: e.req.GroupID, HideHeader: e.req.HideHeader}
	if o.ConnectURL == "" {
		o.ConnectURL = e.req.ConnectURL
	}
	if e.req.IdleTTL != nil {
		o.GroupTimeout = time.Duration(*e.req.IdleTTL * float64(time.Second))
	}
	return o
}

// DeviceOverrides are the settings of one API device for its agent.
type DeviceOverrides struct {
	Silent             bool
	SilentAllowedEmail []string
	GroupTimeout       time.Duration
	ConnectURL         string
	GroupID            string
	HideHeader         bool
}

// Connect registers the device and connects it in the background.
func (r *RemoteDevices) Connect(req *ConnectRequest) (string, error) {
	serial := adb.Serial(req.Host, req.Port)
	r.p.mu.Lock()
	_, known := r.p.state[serial]
	r.p.mu.Unlock()
	r.mu.Lock()
	if _, ok := r.devices[serial]; ok || known {
		r.mu.Unlock()
		return "", ConflictError(fmt.Sprintf("Device %q is already connected", serial))
	}
	e := &remoteEntry{req: req, serial: serial, state: "connecting"}
	r.devices[serial] = e
	r.mu.Unlock()
	if req.Webhook != "" {
		r.Webhooks.Subscribe(serial, req.Webhook)
	}
	r.p.log.Info("connecting remote device", "serial", serial)
	go r.establish(e)
	return serial, nil
}

func (r *RemoteDevices) current(e *remoteEntry) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.devices[e.serial] == e && e.state != "releasing"
}

func (r *RemoteDevices) establish(e *remoteEntry) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := adb.Connect(ctx, r.p.opts.ADBAddr, e.serial); err != nil {
		r.failConnect(e, err.Error())
		return
	}
	if !r.current(e) {
		r.mu.Lock()
		replaced := r.devices[e.serial] != nil && r.devices[e.serial] != e
		r.mu.Unlock()
		if !replaced {
			adb.Disconnect(ctx, r.p.opts.ADBAddr, e.serial)
		}
		return
	}
	deadline := time.Now().Add(r.ConnectTimeout)
	for {
		state := r.p.adbState(e.serial)
		if state == "device" {
			break
		}
		if time.Now().After(deadline) {
			reason := "device did not appear in adb"
			if state != "" {
				reason = fmt.Sprintf("device is %q", state)
			}
			r.failConnect(e, reason)
			return
		}
		time.Sleep(500 * time.Millisecond)
	}
	r.mu.Lock()
	if r.devices[e.serial] != e || e.state == "releasing" {
		r.mu.Unlock()
		return
	}
	e.state = "active"
	r.mu.Unlock()
	r.p.log.Info("remote device connected", "serial", e.serial)
	r.Webhooks.Emit(e.serial, "device.connected", nil)
}

func (r *RemoteDevices) failConnect(e *remoteEntry, reason string) {
	if !r.current(e) {
		return
	}
	r.p.log.Warn("unable to connect remote device", "serial", e.serial, "reason", reason)
	r.release(e.serial, map[string]any{"reason": reason}, "device.connect_failed")
}

// Disconnect releases the device in the background; false when the API did not connect it.
func (r *RemoteDevices) Disconnect(host string, port int) (string, bool) {
	serial := adb.Serial(host, port)
	if !r.Has(serial) {
		return "", false
	}
	go r.release(serial, map[string]any{"reason": "api"}, "device.disconnected")
	return serial, true
}

func (r *RemoteDevices) served(serial string) *remoteEntry {
	e := r.devices[serial]
	if e != nil && (e.state == "connecting" || e.state == "active") {
		return e
	}
	return nil
}

func (r *RemoteDevices) workerReady(serial string) {
	r.mu.Lock()
	e := r.served(serial)
	if e == nil {
		r.mu.Unlock()
		return
	}
	e.ready = true
	recovered := e.recovery != nil
	if recovered {
		e.recovery.Stop()
		e.recovery = nil
	}
	r.mu.Unlock()
	if recovered {
		r.p.log.Info("remote device recovered", "serial", serial)
	}
	r.Webhooks.Emit(serial, "device.ready", nil)
}

func (r *RemoteDevices) workerState(serial string, busy bool, email, reason string) {
	r.mu.Lock()
	e := r.served(serial)
	if e == nil {
		r.mu.Unlock()
		return
	}
	if busy {
		if email != "" && e.owner != nil && *e.owner == email {
			r.mu.Unlock()
			return
		}
		e.owner = &email
		r.mu.Unlock()
		data := map[string]any{}
		if email != "" {
			data["email"] = email
		}
		r.Webhooks.Emit(serial, "device.acquired", data)
		return
	}
	r.mu.Unlock()
	if named, ok := releaseReasons[reason]; ok {
		reason = named
	}
	r.released(serial, reason)
}

// released reports the release of an owned device once
func (r *RemoteDevices) released(serial, reason string) {
	r.mu.Lock()
	e := r.devices[serial]
	if e == nil || e.owner == nil {
		r.mu.Unlock()
		return
	}
	email := *e.owner
	e.owner = nil
	r.mu.Unlock()
	data := map[string]any{}
	if email != "" {
		data["email"] = email
	}
	if reason != "" {
		data["reason"] = reason
	}
	r.Webhooks.Emit(serial, "device.released", data)
}

// startRecovery gives an established device RecoveryTimeout to get a ready agent back
func (r *RemoteDevices) startRecovery(serial, cause string) {
	r.mu.Lock()
	e := r.served(serial)
	if e != nil {
		e.ready = false
	}
	if e == nil || e.state != "active" {
		r.mu.Unlock()
		return
	}
	r.mu.Unlock()
	r.released(serial, "device_absent")
	r.mu.Lock()
	defer r.mu.Unlock()
	if e.recovery != nil {
		return
	}
	r.p.log.Warn("remote device is down, waiting for it to recover", "serial", serial, "cause", cause)
	e.recovery = time.AfterFunc(r.RecoveryTimeout, func() {
		r.mu.Lock()
		e.recovery = nil
		r.mu.Unlock()
		state := r.p.adbState(serial)
		data := map[string]any{"reason": "worker_failed"}
		if state != "device" {
			if state == "" {
				state = "absent"
			}
			data = map[string]any{"reason": "offline", "state": state}
		}
		r.p.log.Warn("remote device did not recover", "serial", serial, "reason", data["reason"])
		r.release(serial, data, "device.disconnected")
	})
}

// lost handles an established device gone from adb or stuck; false while connecting.
func (r *RemoteDevices) lost(serial, reason string) bool {
	r.mu.Lock()
	e := r.devices[serial]
	active := e != nil && e.state == "active"
	r.mu.Unlock()
	if !active {
		return false
	}
	r.p.log.Warn("remote device lost", "serial", serial, "reason", reason)
	r.release(serial, map[string]any{"reason": reason}, "device.disconnected")
	return true
}

// release reports, stops the agent, drops the adb connection and forgets the
// device. A second call waits for the first.
func (r *RemoteDevices) release(serial string, data map[string]any, event string) {
	r.mu.Lock()
	e := r.devices[serial]
	if e == nil {
		r.mu.Unlock()
		return
	}
	if e.release != nil {
		wait := e.release
		r.mu.Unlock()
		<-wait
		return
	}
	e.release = make(chan struct{})
	if e.recovery != nil {
		e.recovery.Stop()
		e.recovery = nil
	}
	r.mu.Unlock()
	r.p.log.Info("releasing remote device", "serial", serial)
	r.released(serial, "device_absent")
	r.mu.Lock()
	e.state = "releasing"
	r.mu.Unlock()
	r.Webhooks.Emit(serial, event, data)
	r.Webhooks.Unsubscribe(serial)
	r.p.stop(serial)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	if err := adb.Disconnect(ctx, r.p.opts.ADBAddr, serial); err != nil {
		r.p.log.Warn("unable to disconnect remote device", "serial", serial, "err", err)
	}
	cancel()
	r.mu.Lock()
	delete(r.devices, serial)
	r.mu.Unlock()
	close(e.release)
}

// shutdown releases every device: nobody would own them after the provider
func (r *RemoteDevices) shutdown() {
	r.mu.Lock()
	serials := make([]string, 0, len(r.devices))
	for serial := range r.devices {
		serials = append(serials, serial)
	}
	r.mu.Unlock()
	var wg sync.WaitGroup
	for _, serial := range serials {
		wg.Add(1)
		go func() {
			defer wg.Done()
			r.release(serial, map[string]any{"reason": "provider_shutdown"}, "device.disconnected")
		}()
	}
	wg.Wait()
}
