package screen

import (
	"testing"

	"github.com/DaniilSmirnov/rehub/go/internal/auth"
)

func TestRoleFor(t *testing.T) {
	automation, manual := AutomationUsage, "manual"
	serial, other := "s1", "s2"
	owner := &auth.User{Email: "o@x"}
	watcher := &auth.User{Email: "w@x", Watch: &serial}
	wrongDevice := &auth.User{Email: "w@x", Watch: &other}
	cases := []struct {
		name  string
		user  *auth.User
		lease *Lease
		want  Role
	}{
		{"owner", owner, &Lease{Email: "o@x", Usage: &manual}, Owner},
		{"another user", owner, &Lease{Email: "z@x"}, ""},
		{"no lease", owner, nil, ""},
		{"watcher under automation", watcher, &Lease{Email: "o@x", Usage: &automation}, Watcher},
		{"watcher without automation", watcher, &Lease{Email: "o@x", Usage: &manual}, ""},
		{"watch token of another device", wrongDevice, &Lease{Email: "o@x", Usage: &automation}, ""},
		{"watch token of the owner is still a watch token", &auth.User{Email: "o@x", Watch: &serial}, &Lease{Email: "o@x", Usage: &manual}, ""},
		{"no email", &auth.User{}, &Lease{Email: ""}, ""},
	}
	for _, c := range cases {
		if got := RoleFor(c.user, serial, c.lease); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}
