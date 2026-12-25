// Package screen is what the Android, iOS and VNC screen streams share: the
// device lease the worker reports, token checks, and the WebSocket clients.
package screen

import (
	"sync"

	"github.com/DaniilSmirnov/rehub/go/internal/auth"
)

// AutomationUsage marks a device reserved through the API: its screen may be
// watched (lib/util/watchutil.ts).
const AutomationUsage = "automation"

// Lease is who holds the device, as base-device's group.lease() gives it.
type Lease struct {
	Email string  `json:"email"`
	Usage *string `json:"usage"`
}

// Role is what a token may do with the current lease.
type Role string

const (
	Owner   Role = "owner"
	Watcher Role = "watcher"
)

// RoleFor mirrors watchutil.screenRole: a watch token is bound to one device
// and is only good while that device is under automation; any other token
// must belong to the lease holder.
func RoleFor(user *auth.User, serial string, lease *Lease) Role {
	if user == nil || user.Email == "" || lease == nil {
		return ""
	}
	if user.Watch != nil {
		if *user.Watch == serial && lease.Usage != nil && *lease.Usage == AutomationUsage {
			return Watcher
		}
		return ""
	}
	if lease.Email == user.Email {
		return Owner
	}
	return ""
}

// LeaseEvent is the group event that changed the lease: join, leave or renew.
type LeaseEvent string

const (
	Join  LeaseEvent = "join"
	Leave LeaseEvent = "leave"
	Renew LeaseEvent = "renew"
)

// Leases holds the latest lease from the worker and tells listeners when it
// changes.
type Leases struct {
	mu        sync.Mutex
	current   *Lease
	listeners []func(LeaseEvent)
}

func (l *Leases) Get() *Lease {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.current == nil {
		return nil
	}
	copied := *l.current
	return &copied
}

// Set records lease (nil: no group) and calls the listeners with event.
func (l *Leases) Set(lease *Lease, event LeaseEvent) {
	l.mu.Lock()
	l.current = lease
	listeners := append([]func(LeaseEvent){}, l.listeners...)
	l.mu.Unlock()
	for _, listener := range listeners {
		listener(event)
	}
}

// OnChange registers a listener for lease events.
func (l *Leases) OnChange(listener func(LeaseEvent)) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.listeners = append(l.listeners, listener)
}
