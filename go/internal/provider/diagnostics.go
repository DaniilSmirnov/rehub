package provider

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"google.golang.org/protobuf/proto"

	"github.com/DaniilSmirnov/rehub/go/internal/adb"
	"github.com/DaniilSmirnov/rehub/go/internal/device"
	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
)

// ControlSerial is the serial the provider answers diagnostics requests as
// (lib/units/provider/diagnostics PROVIDER_CONTROL_SERIAL).
const ControlSerial = "__rehub_provider_control__"

// HistoryEntry is one step of a device's connection history.
type HistoryEntry struct {
	At     int64  `json:"at"`
	Status string `json:"status"`
	Detail string `json:"detail"`
}

// Diagnostic is what the provider knows about a device's connection, shown in
// the device's diagnostics panel.
type Diagnostic struct {
	Serial            string         `json:"serial"`
	Reason            *string        `json:"reason"`
	Status            string         `json:"status"`
	NextRetryAt       *int64         `json:"nextRetryAt"`
	ExternallyManaged bool           `json:"externallyManaged"`
	History           []HistoryEntry `json:"history"`
}

type diagnostics struct {
	mu      sync.Mutex
	order   []string
	entries map[string]*Diagnostic
}

func (d *diagnostics) record(serial, status, detail, reason string, nextRetry time.Time) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.entries == nil {
		d.entries = map[string]*Diagnostic{}
	}
	entry := d.entries[serial]
	if entry == nil {
		// Bound retained history, devices that left adb included
		if len(d.order) >= 1000 {
			delete(d.entries, d.order[0])
			d.order = d.order[1:]
		}
		entry = &Diagnostic{Serial: serial, History: []HistoryEntry{}}
		d.entries[serial] = entry
		d.order = append(d.order, serial)
	}
	entry.Status = status
	if reason != "" {
		entry.Reason = &reason
	}
	entry.NextRetryAt = nil
	if !nextRetry.IsZero() {
		at := nextRetry.UnixMilli()
		entry.NextRetryAt = &at
	}
	entry.History = append(entry.History, HistoryEntry{At: time.Now().UnixMilli(), Status: status, Detail: detail})
	if len(entry.History) > 50 {
		entry.History = entry.History[1:]
	}
}

func (d *diagnostics) get(serial string) (Diagnostic, bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	entry := d.entries[serial]
	if entry == nil {
		return Diagnostic{}, false
	}
	copied := *entry
	copied.History = append([]HistoryEntry(nil), entry.History...)
	return copied, true
}

// Ready is called by an agent once its device is registered and serving.
func (p *Provider) Ready(serial string) {
	p.mu.Lock()
	p.ready[serial] = true
	p.mu.Unlock()
	p.Remote.workerReady(serial)
	p.Workers.workerReady(serial)
	p.diag.record(serial, "ready", "Worker is ready", "", time.Time{})
}

type diagnosticsReply struct {
	Diagnostic
	CanRetry           bool    `json:"canRetry"`
	RetryBlockedReason *string `json:"retryBlockedReason"`
	InProgress         bool    `json:"inProgress"`
}

// Diagnose answers a diagnostics request, starting a manual recovery when retry is set.
func (p *Provider) Diagnose(ctx context.Context, serial string, retry bool) (any, error) {
	diagnostic, ok := p.diag.get(serial)
	if !ok {
		return nil, errors.New("No diagnostics recorded for this device")
	}
	p.mu.Lock()
	state, tracked := p.state[serial]
	p.mu.Unlock()
	tcp := strings.Contains(serial, ":")
	blocked := ""
	switch {
	case p.h.isBusy(serial):
		blocked = "Device is in use"
	case diagnostic.ExternallyManaged || p.Remote.Has(serial):
		blocked = "Connection is managed by the provider API"
	case !tracked && !tcp:
		blocked = "Device is absent from ADB; check its connection"
	case tracked && (state == "unauthorized" || state == "bootloader" || state == "recovery" || state == "sideload"):
		blocked = "Authorize the device or leave boot mode first"
	case tracked && state != "device" && !tcp:
		blocked = "USB transport is offline; check the cable"
	}
	p.h.mu.Lock()
	inProgress := p.h.manual[serial] || diagnostic.Status == "recovering"
	if retry {
		switch {
		case inProgress:
			p.h.mu.Unlock()
			return nil, errors.New("Recovery is already running")
		case blocked != "":
			p.h.mu.Unlock()
			return nil, errors.New(blocked)
		}
		p.h.manual[serial] = true
		inProgress = true
	}
	p.h.mu.Unlock()
	if retry {
		p.diag.record(serial, "recovering", "Manual recovery requested", "", time.Time{})
		// Answer now: the request must not time out while the device reconnects
		go p.manualRecovery(ctx, serial, tracked, state)
		diagnostic, _ = p.diag.get(serial)
	}
	reply := diagnosticsReply{Diagnostic: diagnostic, CanRetry: blocked == "" && !inProgress, InProgress: inProgress}
	if blocked != "" {
		reply.RetryBlockedReason = &blocked
	}
	return map[string]any{"diagnostics": reply}, nil
}

func (p *Provider) manualRecovery(ctx context.Context, serial string, tracked bool, state string) {
	defer func() {
		p.h.mu.Lock()
		delete(p.h.manual, serial)
		p.h.mu.Unlock()
	}()
	err := func() error {
		if tracked {
			p.stop(serial)
			if !p.reconnect(ctx, serial, state) {
				// reconnect starts the agent when the device is back; start it anyway
				// when adb still lists it usable
				p.mu.Lock()
				usable := p.state[serial] == "device"
				p.mu.Unlock()
				if usable && p.wanted(serial) {
					p.start(ctx, serial)
				}
				return errors.New("ADB transport did not recover")
			}
			return nil
		}
		// Only TCP devices seen before reach here
		rctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		if err := adb.Connect(rctx, p.opts.ADBAddr, serial); err != nil {
			return err
		}
		devices, err := adb.Devices(rctx, p.opts.ADBAddr)
		if err != nil {
			return err
		}
		for _, d := range devices {
			if d.Serial == serial && d.State == "device" {
				return nil
			}
		}
		return errors.New("ADB transport did not recover")
	}()
	if err != nil {
		p.diag.record(serial, "waiting", err.Error(), "", time.Time{})
		return
	}
	status := "starting"
	p.mu.Lock()
	if _, running := p.work[serial]; running && p.ready[serial] {
		status = "ready"
	}
	p.mu.Unlock()
	p.diag.record(serial, status, "Manual recovery restored the transport", "", time.Time{})
}

// ServeControl answers diagnostics requests for the provider's devices on its
// own connection to the processor, announcing itself every 10 s so that the
// processor learns where to route them. It returns when ctx ends.
func (p *Provider) ServeControl(ctx context.Context, transport *device.Transport) {
	serveControl(ctx, transport, p.Diagnose)
}

func serveControl(ctx context.Context, transport *device.Transport, diagnose func(context.Context, string, bool) (any, error)) {
	replier := wire.NewReplier(ControlSerial)
	transport.Router.On(&pb.DeviceDiagnosticsRequest{}, func(channel string, message proto.Message, _ []byte) {
		request := message.(*pb.DeviceDiagnosticsRequest)
		body, err := diagnose(ctx, request.GetSerial(), request.GetRetry())
		if err != nil {
			transport.Send(channel, replier.Fail(err.Error(), nil))
			return
		}
		transport.Send(channel, replier.Okay("success", body))
	})
	announce := func() { transport.Send(wire.Global, wire.MustPack(&pb.ProviderControlAnnounce{}, "")) }
	announce()
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			transport.Close()
			return
		case <-ticker.C:
			announce()
		}
	}
}
