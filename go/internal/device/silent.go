package device

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"reflect"
	"sync"
	"time"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/anypb"

	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
)

// Silent is a device shown by a direct provider/serial link and never stored
// in the database (base-device/support/silent-runtime): it keeps the device's
// state as a JSON snapshot it publishes, and leases it to one actor at a time.
// Commands need the lease's instance and lease ids.
type Silent struct {
	serial     string
	instanceID string
	allowed    []string
	timeout    time.Duration
	publish    func(json string)

	mu            sync.Mutex
	sequence      uint32
	group         *Group
	leaseID       string
	owner         *pb.SilentActor
	phase         string // free, acquiring, owned, releasing
	acquiring     chan struct{}
	releasing     chan struct{}
	reportedReady bool
	failed        bool
	closed        bool
	state         map[string]any
	inactivity    inactivity
}

// SilentOptions configure a silent device.
type SilentOptions struct {
	Provider string
	Serial   string
	// Users allowed to take the device; empty allows everyone
	AllowedEmails []string
	// Inactivity before an owned device is released; 0 never
	Timeout    time.Duration
	HideHeader bool
}

// SilentError is a refusal the UI tells apart by its code.
type SilentError string

func (e SilentError) Error() string { return string(e) }

func newInstanceID() string {
	b := make([]byte, 16)
	rand.Read(b)
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	h := hex.EncodeToString(b)
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
}

// EnableSilent makes the transport serve a silent device. Call it before NewGroup.
func (t *Transport) EnableSilent(opts SilentOptions) *Silent {
	s := &Silent{
		serial: opts.Serial, instanceID: newInstanceID(), allowed: opts.AllowedEmails, timeout: opts.Timeout,
		phase: "free",
		publish: func(state string) {
			t.Send(wire.Global, wire.MustPack(&pb.SilentDeviceSnapshot{Json: proto.String(state)}, ""))
		},
	}
	s.inactivity.mu = &s.mu
	s.state = map[string]any{
		"serial": opts.Serial, "provider": map[string]any{"name": opts.Provider}, "silent": true,
		"hideHeader": opts.HideHeader, "instanceId": s.instanceID, "present": true, "ready": false,
		"status": float64(pb.DeviceStatus_PREPARING), "owner": nil, "using": false, "usage": nil,
		"remoteConnect": false, "remoteConnectUrl": nil, "reverseForwards": []any{},
	}
	t.mu.Lock()
	t.silent = s
	t.mu.Unlock()
	return s
}

func (s *Silent) bindGroup(g *Group) {
	s.mu.Lock()
	s.group = g
	s.mu.Unlock()
}

func (s *Silent) context() *pb.SilentEventContext {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sequence++
	c := &pb.SilentEventContext{InstanceId: proto.String(s.instanceID), Sequence: proto.Uint32(s.sequence)}
	if s.leaseID != "" {
		c.LeaseId = proto.String(s.leaseID)
	}
	return c
}

func (s *Silent) checkActor(actor *pb.SilentActor) error {
	if actor.GetEmail() == "" {
		return SilentError("unauthorized")
	}
	if len(s.allowed) == 0 {
		return nil
	}
	for _, email := range s.allowed {
		if email == actor.GetEmail() {
			return nil
		}
	}
	return SilentError("forbidden")
}

func copyJSON(v any) any {
	b, _ := json.Marshal(v)
	var out any
	json.Unmarshal(b, &out)
	return out
}

func (s *Silent) describeLocked(actor *pb.SilentActor) map[string]any {
	device := copyJSON(s.state).(map[string]any)
	using := s.phase == "owned" && s.owner.GetEmail() == actor.GetEmail()
	device["using"] = using
	if !using {
		device["remoteConnectUrl"] = nil
	}
	return device
}

// Describe is the state as actor may see it.
func (s *Silent) Describe(actor *pb.SilentActor) (map[string]any, error) {
	if err := s.checkActor(actor); err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.describeLocked(actor), nil
}

func (s *Silent) acquired(actor *pb.SilentActor) map[string]any {
	return map[string]any{"device": s.describeLocked(actor), "instanceId": s.instanceID, "leaseId": s.leaseID, "sequence": s.sequence}
}

// Acquire leases the device to actor, or renews the lease it holds.
func (s *Silent) Acquire(actor *pb.SilentActor, instanceID string) (map[string]any, error) {
	if err := s.checkActor(actor); err != nil {
		return nil, err
	}
	s.mu.Lock()
	switch {
	case s.closed:
		s.mu.Unlock()
		return nil, SilentError("device_absent")
	case instanceID != s.instanceID:
		s.mu.Unlock()
		return nil, SilentError("stale_instance")
	case s.releasing != nil || s.phase == "releasing":
		s.mu.Unlock()
		return nil, SilentError("busy")
	case s.owner != nil && s.owner.GetEmail() != actor.GetEmail():
		s.mu.Unlock()
		return nil, SilentError("busy")
	}
	if s.phase == "acquiring" {
		wait := s.acquiring
		s.mu.Unlock()
		<-wait
		s.mu.Lock()
	}
	switch {
	case s.closed:
		s.mu.Unlock()
		return nil, SilentError("device_absent")
	case s.releasing != nil || s.phase == "releasing":
		s.mu.Unlock()
		return nil, SilentError("busy")
	case s.phase == "owned":
		s.inactivity.keepalive()
		defer s.mu.Unlock()
		return s.acquired(actor), nil
	}
	ready, _ := s.state["ready"].(bool)
	if !ready || s.group == nil {
		s.mu.Unlock()
		return nil, SilentError("not_ready")
	}
	s.phase = "acquiring"
	s.owner = actor
	s.acquiring = make(chan struct{})
	group := s.group
	s.mu.Unlock()

	err := group.JoinExclusive(Owner{Email: actor.GetEmail(), Name: actor.GetName(), Group: actor.GetGroup()},
		actor.GetAdbKeys(), actor.GetAdbPublicKeys(), s.timeout)
	s.mu.Lock()
	close(s.acquiring)
	if err != nil {
		group.LeaveExclusive("acquire_failed")
		s.phase = "free"
		s.owner = nil
		s.mu.Unlock()
		return nil, err
	}
	s.leaseID = newInstanceID()
	s.phase = "owned"
	s.state["owner"] = map[string]any{"email": actor.GetEmail(), "name": actor.GetName(), "group": actor.GetGroup()}
	s.state["usage"] = "debug"
	s.state["likelyLeaveReason"] = nil
	s.changedLocked()
	if !s.closed && s.releasing == nil {
		s.inactivity.start(s.timeout, func() { go s.Release("timeout") })
	}
	if s.closed || s.releasing != nil || s.phase != "owned" {
		s.mu.Unlock()
		return nil, SilentError("session_ended")
	}
	defer s.mu.Unlock()
	return s.acquired(actor), nil
}

// Authorize checks that a command comes with the current lease, and counts it as activity.
func (s *Silent) Authorize(c *pb.SilentCommandContext) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.phase != "owned" || c.GetInstanceId() != s.instanceID || c.GetLeaseId() != s.leaseID {
		return SilentError("not_owner")
	}
	s.inactivity.keepalive()
	return nil
}

// Release ends the lease; a second call waits for the release under way.
func (s *Silent) Release(reason string) error {
	s.mu.Lock()
	if s.releasing != nil {
		wait := s.releasing
		s.mu.Unlock()
		<-wait
		return nil
	}
	done := make(chan struct{})
	s.releasing = done
	s.inactivity.stop()
	if s.phase == "acquiring" {
		wait := s.acquiring
		s.mu.Unlock()
		<-wait
		s.mu.Lock()
	}
	defer func() {
		s.mu.Lock()
		s.releasing = nil
		s.mu.Unlock()
		close(done)
	}()
	if s.phase == "free" {
		s.mu.Unlock()
		return nil
	}
	s.phase = "releasing"
	s.leaseID = ""
	s.state["owner"] = nil
	s.state["usage"] = nil
	s.state["remoteConnect"] = false
	s.state["remoteConnectUrl"] = nil
	s.state["likelyLeaveReason"] = reason
	s.changedLocked()
	group := s.group
	s.mu.Unlock()
	if group != nil {
		group.LeaveExclusive(reason)
	}
	s.mu.Lock()
	s.owner = nil
	s.phase = "free"
	s.changedLocked()
	s.mu.Unlock()
	return nil
}

func (s *Silent) changedLocked() {
	b, _ := json.Marshal(s.state)
	go s.publish(string(b))
}

// Close marks the device absent and releases it.
func (s *Silent) Close() {
	s.mu.Lock()
	s.closed = true
	s.state["ready"] = false
	s.inactivity.stop()
	s.mu.Unlock()
	s.Release("device_absent")
}

var toJSON = protojson.MarshalOptions{UseEnumNumbers: true, AllowPartial: true}

func fields(m proto.Message) map[string]any {
	b, err := toJSON.Marshal(m)
	if err != nil {
		return map[string]any{}
	}
	out := map[string]any{}
	json.Unmarshal(b, &out)
	delete(out, "serial")
	delete(out, "id")
	return out
}

func merge(base any, patch map[string]any) map[string]any {
	out := map[string]any{}
	if m, ok := base.(map[string]any); ok {
		for k, v := range m {
			out[k] = v
		}
	}
	for k, v := range patch {
		out[k] = v
	}
	return out
}

type silentUpdate struct {
	patch         map[string]any
	reportedReady *bool
	forward       bool
}

func boolPtr(b bool) *bool { return &b }

// reduce is silent-snapshot.ts: what an event changes in the snapshot.
func (s *Silent) reduce(event *anypb.Any) *silentUpdate {
	m, err := anypb.UnmarshalNew(event, proto.UnmarshalOptions{AllowPartial: true, DiscardUnknown: true})
	if err != nil {
		return nil
	}
	state := s.state
	provider := func(p proto.Message) map[string]any {
		out := map[string]any{}
		if p != nil && p.ProtoReflect().IsValid() {
			out = fields(p)
		}
		out["name"] = state["provider"].(map[string]any)["name"]
		return out
	}
	switch m := m.(type) {
	case *pb.DeviceIntroductionMessage:
		return &silentUpdate{patch: map[string]any{"provider": provider(m.GetProvider()), "status": float64(m.GetStatus())}, forward: true}
	case *pb.DeviceIosIntroductionMessage:
		return &silentUpdate{patch: map[string]any{"provider": provider(m.GetProvider()), "status": float64(m.GetStatus())}, forward: true}
	case *pb.DeviceIdentityMessage:
		return &silentUpdate{patch: fields(m)}
	case *pb.InitializeIosDeviceState:
		if o := m.GetOptions(); o != nil {
			return &silentUpdate{patch: map[string]any{
				"manufacturer": "Apple", "model": o.GetName(), "product": o.GetName(), "marketName": o.GetMarketName(),
				"platform": o.GetPlatform(), "sdk": o.GetSdk(), "abi": o.GetArchitecture(), "service": fields(o.GetService()),
				"status": float64(m.GetStatus()), "capabilities": map[string]any{"hasTouch": true, "hasCursor": false},
			}}
		}
		return &silentUpdate{patch: map[string]any{"status": float64(m.GetStatus())}}
	case *pb.SdkIosVersion:
		return &silentUpdate{patch: map[string]any{"sdk": m.GetSdkVersion()}}
	case *pb.SizeIosDevice:
		return &silentUpdate{patch: map[string]any{"display": merge(merge(state["display"], map[string]any{"rotation": float64(0)}), fields(m))}}
	case *pb.DeviceReadyMessage:
		return &silentUpdate{patch: map[string]any{"channel": m.GetChannel()}, reportedReady: boolPtr(true), forward: true}
	case *pb.DeviceStatusMessage:
		return &silentUpdate{patch: map[string]any{"status": float64(m.GetStatus())}}
	case *pb.DeviceAbsentMessage:
		return &silentUpdate{patch: map[string]any{"present": false}, reportedReady: boolPtr(false), forward: true}
	case *pb.BatteryEvent:
		return &silentUpdate{patch: map[string]any{"battery": fields(m)}}
	case *pb.DeviceBrowserMessage:
		return &silentUpdate{patch: map[string]any{"browser": fields(m)}}
	case *pb.GetServicesAvailabilityMessage:
		return &silentUpdate{patch: map[string]any{"service": merge(state["service"], fields(m))}}
	case *pb.ConnectivityEvent:
		return &silentUpdate{patch: map[string]any{"network": fields(m)}}
	case *pb.PhoneStateEvent:
		return &silentUpdate{patch: map[string]any{"network": merge(state["network"], fields(m))}}
	case *pb.CapabilitiesMessage:
		return &silentUpdate{patch: map[string]any{"capabilities": fields(m)}}
	case *pb.AirplaneModeEvent:
		return &silentUpdate{patch: map[string]any{"airplaneMode": m.GetEnabled()}}
	case *pb.RotationEvent:
		return &silentUpdate{patch: map[string]any{"display": merge(state["display"], fields(m))}}
	case *pb.ConnectStartedMessage:
		return &silentUpdate{patch: map[string]any{"remoteConnect": true, "remoteConnectUrl": m.GetUrl()}}
	case *pb.ConnectStoppedMessage:
		return &silentUpdate{patch: map[string]any{"remoteConnect": false, "remoteConnectUrl": nil}}
	}
	return nil
}

// observe folds an outgoing event into the snapshot and tells whether the
// processor still needs the event itself.
func (s *Silent) observe(event *anypb.Any) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	update := s.reduce(event)
	if update == nil {
		return true
	}
	if update.reportedReady != nil {
		s.reportedReady = *update.reportedReady
	}
	display, _ := s.state["display"].(map[string]any)
	if d, ok := update.patch["display"].(map[string]any); ok {
		display = d
	}
	url, _ := display["url"].(string)
	update.patch["ready"] = !s.failed && !s.closed && s.reportedReady && url != ""
	changed := false
	for k, v := range update.patch {
		v = copyJSON(v)
		update.patch[k] = v
		if !reflect.DeepEqual(s.state[k], v) {
			changed = true
		}
	}
	if changed {
		for k, v := range update.patch {
			s.state[k] = v
		}
		s.changedLocked()
	}
	return update.forward
}

// inactivity releases a lease nobody used for its timeout (InactivityMonitor).
type inactivity struct {
	// The lock of the owner, held by every other method's caller
	mu      *sync.Mutex
	timer   *time.Timer
	last    time.Time
	timeout time.Duration
	fire    func()
}

func (i *inactivity) start(timeout time.Duration, fire func()) {
	i.stop()
	// 0 disables the timeout and 1 ms means unlimited
	if timeout == 0 || timeout == time.Millisecond {
		return
	}
	i.timeout, i.fire, i.last = timeout, fire, time.Now()
	i.schedule(timeout)
}

func (i *inactivity) schedule(after time.Duration) {
	var timer *time.Timer
	timer = time.AfterFunc(after, func() {
		i.mu.Lock()
		fire, remaining := i.fire, i.timeout-time.Since(i.last)
		if i.timer != timer {
			i.mu.Unlock()
			return
		}
		if remaining > 0 {
			i.schedule(remaining)
			i.mu.Unlock()
			return
		}
		i.timer, i.fire = nil, nil
		i.mu.Unlock()
		if fire != nil {
			fire()
		}
	})
	i.timer = timer
}

func (i *inactivity) keepalive() {
	if i.fire != nil {
		i.last = time.Now()
	}
}

func (i *inactivity) stop() {
	if i.timer != nil {
		i.timer.Stop()
	}
	i.timer, i.fire, i.timeout = nil, nil, 0
}

var errNotSilent = errors.New("not_silent")
