package srv

import (
	"context"
	"errors"
	"net"
	"testing"
)

type fake map[string][]*net.SRV

func (f fake) LookupSRV(_ context.Context, _, _, name string) (string, []*net.SRV, error) {
	if r, ok := f[name]; ok {
		return name, r, nil
	}
	return "", nil, errors.New("no such host")
}

func TestResolve(t *testing.T) {
	r := fake{"proc.example": {{Target: "a.example.", Port: 7160}, {Target: "b.example.", Port: 7161}}}
	got, err := Resolve(context.Background(), r, "srv+tcp://proc.example")
	if err != nil || len(got) != 2 || got[0] != "tcp://a.example:7160" || got[1] != "tcp://b.example:7161" {
		t.Fatal(got, err)
	}
	if got, _ := Resolve(context.Background(), r, "tcp://127.0.0.1:7160"); got[0] != "tcp://127.0.0.1:7160" {
		t.Fatal(got)
	}
	first, err := First(context.Background(), r, []string{"srv+tcp://missing", "srv+tcp://proc.example"})
	if err != nil || first != "tcp://a.example:7160" {
		t.Fatal(first, err)
	}
	if _, err := Resolve(context.Background(), r, "proc"); err == nil {
		t.Fatal("no protocol accepted")
	}
}
