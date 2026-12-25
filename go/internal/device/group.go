package device

import (
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/DaniilSmirnov/rehub/go/internal/wire"
	"github.com/DaniilSmirnov/rehub/go/internal/wire/pb"
	"google.golang.org/protobuf/proto"
)

// Owner is who holds the device.
type Owner struct {
	Email string
	Name  string
	Group string
}

func ownerFrom(m *pb.OwnerMessage) Owner {
	return Owner{Email: m.GetEmail(), Name: m.GetName(), Group: m.GetGroup()}
}

func (o Owner) message() *pb.OwnerMessage {
	return &pb.OwnerMessage{Email: proto.String(o.Email), Name: proto.String(o.Name), Group: proto.String(o.Group)}
}

// JoinEvent is a booking: a new owner, or the same one renewing.
type JoinEvent struct {
	Owner   Owner
	Timeout time.Duration
	Usage   string
	// adb key fingerprints, and the full keys stored for some of them
	ADBKeys       []string
	ADBPublicKeys []string
}

// Lease is the current owner and usage.
type Lease struct {
	Email string
	Usage *string
}

var ErrNoGroup = errors.New("no group")

// Group is the device's lease (base-device/plugins/group.ts): GroupMessage
// books it, UngroupMessage or inactivity releases it.
type Group struct {
	serial         string
	defaultTimeout time.Duration
	transport      *Transport
	log            *slog.Logger

	mu       sync.Mutex
	owner    *Owner
	usage    *string
	timeout  time.Duration
	last     time.Time
	timer    *time.Timer
	onJoin   []func(JoinEvent)
	onRenew  []func(JoinEvent)
	onLeave  []func(Owner, string)
	check    func(requirements []*pb.DeviceRequirement) error
	now      func() time.Time
	afterNow func(time.Duration, func()) *time.Timer
}

// NewGroup handles group commands on transport. defaultTimeout applies when a
// booking names none.
func NewGroup(serial string, defaultTimeout time.Duration, transport *Transport, log *slog.Logger) *Group {
	g := &Group{serial: serial, defaultTimeout: defaultTimeout, transport: transport, log: log, now: time.Now, afterNow: time.AfterFunc}
	g.OnJoin(g.publishBooking)
	g.OnRenew(g.publishBooking)
	g.OnLeave(func(owner Owner, reason string) {
		log.Info("no longer owned", "email", owner.Email, "reason", reason)
		transport.Send(wire.Global, wire.MustPack(&pb.LeaveGroupMessage{
			Serial: proto.String(serial), Owner: owner.message(), Reason: proto.String(reason),
		}, ""))
	})
	transport.Router.On(&pb.GroupMessage{}, g.handleGroup)
	transport.Router.On(&pb.UngroupMessage{}, g.handleUngroup)
	if silent := transport.Silent(); silent != nil {
		// A silent lease counts only authorized commands, in the silent runtime
		silent.bindGroup(g)
	} else {
		transport.OnActivity(g.Keepalive)
	}
	return g
}

func (g *Group) publishBooking(e JoinEvent) {
	g.log.Info("now owned", "email", e.Owner.Email, "group", e.Owner.Name, "timeout", e.Timeout)
	g.transport.Send(wire.Global, wire.MustPack(&pb.JoinGroupMessage{
		Serial: proto.String(g.serial), Owner: e.Owner.message(),
		Usage: proto.String(e.Usage), Timeout: proto.Uint32(uint32(e.Timeout / time.Millisecond)),
	}, ""))
}

func (g *Group) OnJoin(fn func(JoinEvent)) {
	g.mu.Lock()
	g.onJoin = append(g.onJoin, fn)
	g.mu.Unlock()
}
func (g *Group) OnRenew(fn func(JoinEvent)) {
	g.mu.Lock()
	g.onRenew = append(g.onRenew, fn)
	g.mu.Unlock()
}
func (g *Group) OnLeave(fn func(Owner, string)) {
	g.mu.Lock()
	g.onLeave = append(g.onLeave, fn)
	g.mu.Unlock()
}

// SetCheck sets a check run before a booking or a release (Android: the
// device must match the requirements); an error refuses the command.
func (g *Group) SetCheck(check func([]*pb.DeviceRequirement) error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.check = check
}

// Owner is the current owner.
func (g *Group) Owner() (Owner, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.owner == nil {
		return Owner{}, ErrNoGroup
	}
	return *g.owner, nil
}

// Lease is the current lease, nil when the device is free.
func (g *Group) Lease() *Lease {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.owner == nil {
		return nil
	}
	return &Lease{Email: g.owner.Email, Usage: g.usage}
}

// Join books the device: the same owner renews, another takes it over.
func (g *Group) Join(owner Owner, timeout time.Duration, usage string, keys, publicKeys []string) {
	if owner.Group == "" {
		g.log.Error("new group is not valid", "owner", owner)
		return
	}
	event := JoinEvent{Owner: owner, Timeout: timeout, ADBKeys: keys, ADBPublicKeys: publicKeys}
	g.mu.Lock()
	if g.owner != nil && g.owner.Email == owner.Email {
		event.Owner = *g.owner
		if g.usage != nil {
			event.Usage = *g.usage
		}
		g.startTimeoutLocked(timeout)
		listeners := g.onRenew
		g.mu.Unlock()
		for _, fn := range listeners {
			fn(event)
		}
		return
	}
	// A takeover ends the previous lease without announcing it
	g.owner = &owner
	g.usage = nil
	if usage != "" {
		g.usage = proto.String(usage)
	}
	event.Usage = usage
	g.startTimeoutLocked(timeout)
	listeners := g.onJoin
	g.mu.Unlock()
	for _, fn := range listeners {
		fn(event)
	}
}

// Leave releases the device; reason goes to the LeaveGroupMessage.
func (g *Group) Leave(reason string) {
	g.mu.Lock()
	if g.owner == nil {
		g.mu.Unlock()
		return
	}
	owner := *g.owner
	g.stopTimeoutLocked()
	listeners := g.onLeave
	g.mu.Unlock()
	// Listeners still see the old owner, as in Node
	for _, fn := range listeners {
		fn(owner, reason)
	}
	g.mu.Lock()
	if g.owner != nil && *g.owner == owner {
		g.owner = nil
		g.usage = nil
	}
	g.mu.Unlock()
}

// Keepalive counts as activity on the current lease.
func (g *Group) Keepalive() {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.timer != nil {
		g.last = g.now()
	}
}

// 0 disables the timeout and 1 ms means unlimited, as InactivityMonitor does.
func (g *Group) startTimeoutLocked(timeout time.Duration) {
	g.stopTimeoutLocked()
	if timeout == 0 || timeout == time.Millisecond {
		return
	}
	g.timeout = timeout
	g.last = g.now()
	g.scheduleLocked(timeout)
}

func (g *Group) scheduleLocked(after time.Duration) {
	var timer *time.Timer
	timer = g.afterNow(after, func() {
		g.mu.Lock()
		if g.timer != timer {
			g.mu.Unlock()
			return
		}
		remaining := g.timeout - g.now().Sub(g.last)
		if remaining > 0 {
			g.scheduleLocked(remaining)
			g.mu.Unlock()
			return
		}
		g.timer = nil
		g.mu.Unlock()
		g.Leave("automatic_timeout")
	})
	g.timer = timer
}

func (g *Group) stopTimeoutLocked() {
	if g.timer != nil {
		g.timer.Stop()
		g.timer = nil
	}
}

func (g *Group) runCheck(channel string, requirements []*pb.DeviceRequirement, reply *wire.Replier) bool {
	g.mu.Lock()
	check := g.check
	g.mu.Unlock()
	if check == nil {
		return true
	}
	if err := check(requirements); err != nil {
		g.log.Error("refused before processing group command", "err", err)
		g.transport.Send(channel, reply.Fail(err.Error(), nil))
		return false
	}
	return true
}

func (g *Group) handleGroup(channel string, message proto.Message, _ []byte) {
	m := message.(*pb.GroupMessage)
	reply := wire.NewReplier(g.serial)
	if !g.runCheck(channel, m.GetRequirements(), reply) {
		return
	}
	timeout := g.defaultTimeout
	if m.GetTimeout() != 0 {
		timeout = time.Duration(m.GetTimeout()) * time.Millisecond
	}
	g.Join(ownerFrom(m.GetOwner()), timeout, m.GetUsage(), m.GetKeys(), m.GetPublicKeys())
	g.transport.Send(channel, reply.Okay("", nil))
}

func (g *Group) handleUngroup(channel string, message proto.Message, _ []byte) {
	m := message.(*pb.UngroupMessage)
	reply := wire.NewReplier(g.serial)
	if !g.runCheck(channel, m.GetRequirements(), reply) {
		return
	}
	g.Leave("ungroup_request")
	g.transport.Send(channel, reply.Okay("", nil))
}

// ErrBusy refuses an exclusive join on an owned device.
var ErrBusy = errors.New("busy")

// JoinExclusive leases a free device to owner for a silent session. The
// silent runtime keeps the inactivity timer, not the group.
func (g *Group) JoinExclusive(owner Owner, keys, publicKeys []string, timeout time.Duration) error {
	g.mu.Lock()
	if g.owner != nil {
		g.mu.Unlock()
		return ErrBusy
	}
	g.owner = &owner
	g.usage = proto.String("debug")
	listeners := g.onJoin
	g.mu.Unlock()
	event := JoinEvent{Owner: owner, Timeout: timeout, Usage: "debug", ADBKeys: keys, ADBPublicKeys: publicKeys}
	for _, fn := range listeners {
		fn(event)
	}
	return nil
}

// LeaveExclusive ends a silent session.
func (g *Group) LeaveExclusive(reason string) {
	g.mu.Lock()
	owner := g.owner
	g.owner, g.usage = nil, nil
	g.stopTimeoutLocked()
	listeners := g.onLeave
	g.mu.Unlock()
	if owner == nil {
		return
	}
	for _, fn := range listeners {
		fn(*owner, reason)
	}
}
